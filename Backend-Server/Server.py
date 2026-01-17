import time
import json
import sys
import os
import random
import asyncio
import aiohttp
import aiofiles
import re
from datetime import datetime
import logging
from logging.handlers import RotatingFileHandler
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
from typing import Dict, List, Optional, Union, Tuple, Any

from http import HTTPStatus
from dashscope import Generation

from fastapi import FastAPI, Request, HTTPException, Depends, BackgroundTasks, UploadFile, File, Form, Query, Path
from fastapi.responses import JSONResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from pydantic_settings import BaseSettings
import aiomysql
from aiomysql import Pool, DictCursor
import uvicorn

# 配置系统输出日志
logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

# 创建控制台处理器
console_handler = logging.StreamHandler()
console_formatter = logging.Formatter(
    '%(asctime)s - %(levelname)s - %(message)s')
console_handler.setFormatter(console_formatter)
logger.addHandler(console_handler)

# 自定义访问日志（单独配置，不干扰主日志）
custom_logger = logging.getLogger("custom_access")
custom_logger.setLevel(logging.INFO)
custom_logger.propagate = False  # 重要：阻止传播到根日志记录器

file_handler = RotatingFileHandler(
    "access.log", maxBytes=20 * 1024 * 1024, backupCount=5, encoding="utf-8"
)
formatter = logging.Formatter(
    "%(asctime)s - %(remote_addr)s - %(method)s %(url)s - %(status_code)s - "
    "User-Agent: %(user_agent)s - Referer: %(referer)s - Duration: %(duration)s ms"
)
file_handler.setFormatter(formatter)
custom_logger.addHandler(file_handler)

# 配置类


class Settings(BaseSettings):
    db_host: str
    db_user: str
    db_password: str
    db_name: str
    db_port: int = 3306
    wx_app_id: str
    wx_app_secret: str
    ai_model_name: str
    ai_api_key: str

    class Config:
        env_file = ".env"


try:
    settings = Settings()
except Exception as e:
    print(f"配置加载失败: {e}")
    print("请检查 .env 文件配置是否正确")
    exit(1)

# 应用初始化
app = FastAPI(title="考核助手服务端", version="2.0")

# CORS 配置
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 静态文件服务
UPLOAD_FOLDER = "uploads"
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOAD_FOLDER), name="uploads")

RESOURCE_FOLDER = 'res'
os.makedirs(RESOURCE_FOLDER, exist_ok=True)
app.mount("/res", StaticFiles(directory=RESOURCE_FOLDER), name="res")

# 线程池用于执行同步代码
thread_pool = ThreadPoolExecutor(max_workers=10)

# 错误响应工具函数


def create_error_response(code: int, message: str, details: Any = None):
    return JSONResponse(
        status_code=200,
        content={
            "code": code,
            "message": message,
            "data": details
        }
    )

# 中间件


@app.middleware("http")
async def add_process_time_header(request: Request, call_next):
    start_time = time.perf_counter()

    # 记录请求信息
    request.state.remote_addr = request.headers.get(
        "X-Forwarded-For", request.client.host)
    request.state.method = request.method
    request.state.url = str(request.url)
    request.state.user_agent = request.headers.get("User-Agent", "Unknown")
    request.state.referer = request.headers.get("Referer", "None")

    response = await call_next(request)

    duration = (time.perf_counter() - start_time) * 1000
    custom_logger.info(
        f"{request.state.method} {request.state.url} - {response.status_code}",
        extra={
            "remote_addr": request.state.remote_addr,
            "method": request.state.method,
            "url": request.state.url,
            "status_code": response.status_code,
            "user_agent": request.state.user_agent,
            "referer": request.state.referer,
            "duration": f"{duration:.3f}",
        },
    )
    return response


# 数据库连接池管理 - 使用进程级单例
class Database:
    _pools = {}  # 进程ID到连接池的映射
    _lock = asyncio.Lock()

    @classmethod
    async def get_pool(cls) -> Pool:
        pid = os.getpid()
        if pid not in cls._pools:
            async with cls._lock:
                if pid not in cls._pools:  # 双重检查锁定
                    try:
                        cls._pools[pid] = await aiomysql.create_pool(
                            host=settings.db_host,
                            port=settings.db_port,
                            user=settings.db_user,
                            password=settings.db_password,
                            db=settings.db_name,
                            minsize=2,
                            maxsize=5,
                            autocommit=True,
                            pool_recycle=3600  # 连接回收时间
                        )
                        logger.info(f"进程 {pid} 创建数据库连接池成功")
                    except Exception as e:
                        logger.error(f"进程 {pid} 创建数据库连接池失败: {str(e)}")
                        raise
        return cls._pools[pid]

    @classmethod
    async def close_pools(cls):
        async with cls._lock:
            for pid, pool in cls._pools.items():
                try:
                    pool.close()
                    await pool.wait_closed()
                    logger.info(f"进程 {pid} 数据库连接池已关闭")
                except Exception as e:
                    logger.error(f"关闭进程 {pid} 连接池失败: {str(e)}")
            cls._pools.clear()

# 依赖注入


async def get_db_connection():
    try:
        pool = await Database.get_pool()
        async with pool.acquire() as conn:
            yield conn
    except Exception as e:
        logger.error(f"数据库连接错误: {str(e)}")
        raise HTTPException(status_code=500, detail="数据库连接失败")

# Pydantic 模型


class CheckAnswerRequest(BaseModel):
    bank_id: int
    question_id: int
    answer: str
    wx_openId: Optional[str] = None


class BankUnlockRequest(BaseModel):
    bank_id: int
    encrypt_key: str
    wx_openId: str


class BankUpdateRequest(BaseModel):
    bank_id: int
    qb_name: str
    share_mode: int
    encrypt_key: Optional[str] = None
    primary_outline: Optional[str] = None
    secondary_outline: Optional[str] = None


class DeleteBankRequest(BaseModel):
    bank_id: int
    wx_openId: str


class BankStatusRequest(BaseModel):
    bank_id: int
    wx_openId: str
    status: int


class BankAccessRequest(BaseModel):
    wx_openId: str
    bank_id: int


class RecentUsedRequest(BaseModel):
    wx_openId: str
    limit: Optional[int] = 5


class SearchBanksRequest(BaseModel):
    keyword: str
    wx_openId: str


class AskAIRequest(BaseModel):
    bank_id: int
    question_id: int
    user_answer: str


class WxLoginRequest(BaseModel):
    code: str


class UserDataSaveRequest(BaseModel):
    openId: str
    userData: dict
    metadata: dict
    timestamp: int


class TelemetryRequest(BaseModel):
    wx_openId: str
    device_model: Optional[str] = None
    device_brand: Optional[str] = None
    os_version: Optional[str] = None
    sdk_version: Optional[str] = None
    screen_width: Optional[int] = None
    screen_height: Optional[int] = None
    language: Optional[str] = None
    wx_version: Optional[str] = None
    app_version: Optional[str] = None
    network_type: Optional[str] = None
    device_id: str


# 常量定义
VALID_QUESTION_TYPES = {
    '单选题': ['单选题', '单选', 'single', 'single_choice'],
    '多选题': ['多选题', '多选', 'multi', 'multiple_choice'],
    '判断题': ['判断题', '判断', 'judge', 'true_false']
}
JUDGE_OPTIONS = ['正确', '错误']
ANSWER_MAPPING = {
    '判断题': {
        '正确': 'A', '对': 'A', 'yes': 'A', 'true': 'A',
        '错误': 'B', '错': 'B', 'no': 'B', 'false': 'B', '不正确': 'B'
    }
}
ERROR_CODES = {
    'DUPLICATE_QUESTION_IDS': 3,
    'NO_VALID_QUESTIONS': 4,
    'MISSING_REQUIRED_COLUMN': 5,
    'INVALID_QUESTION_ID': 6,
    'OTHER_ERROR': 7,
}

category_tree = [
    {
        "name": "安全生产",
        "children": [
            {"name": "电力安规"},
            {"name": "特种作业"},
            {"name": "建筑施工"},
            {"name": "安全监管"},
            {"name": "道路运输"},
            {"name": "企业两类"},
            {"name": "其他"}
        ]
    },
    {
        "name": "建筑工程",
        "children": [
            {"name": "建造师"},
            {"name": "建筑师"},
            {"name": "工程师"},
            {"name": "测绘师"},
            {"name": "规划师"},
            {"name": "监理师"},
            {"name": "八大员"},
            {"name": "其他"}
        ]
    },
    {
        "name": "经济金融",
        "children": [
            {"name": "经济师"},
            {"name": "银行专资"},
            {"name": "从业资格"},
            {"name": "水平评价"},
            {"name": "其他"}
        ]
    },
    {
        "name": "会计财税",
        "children": [
            {"name": "会计职称"},
            {"name": "会计师"},
            {"name": "审计师"},
            {"name": "税务师"},
            {"name": "统计师"},
            {"name": "评估师"},
            {"name": "规划师"},
            {"name": "其他"}
        ]
    },
    {
        "name": "职业资格",
        "children": [
            {"name": "法律行政"},
            {"name": "公共服务"},
            {"name": "经济贸易"},
            {"name": "技术工程"},
            {"name": "交通运输"},
            {"name": "健康教育"},
            {"name": "安全特种"},
            {"name": "其他"}
        ]
    },
    {
        "name": "教师资格",
        "children": [
            {"name": "幼儿"},
            {"name": "小学"},
            {"name": "中学"},
            {"name": "初中"},
            {"name": "高中"},
            {"name": "其他"}
        ]
    },
    {
        "name": "技能鉴定",
        "children": [
            {"name": "健康护理"},
            {"name": "技术工程"},
            {"name": "安全应急"},
            {"name": "交通运输"},
            {"name": "管理服务"},
            {"name": "其他"}
        ]
    },
    {
        "name": "医药卫生",
        "children": [
            {"name": "执业医师"},
            {"name": "执业药师"},
            {"name": "执业兽医"},
            {"name": "护理"},
            {"name": "健康管理师"},
            {"name": "其他"}
        ]
    },
    {
        "name": "考公考编",
        "children": [
            {"name": "公务员"},
            {"name": "事业单位"},
            {"name": "三支一扶"},
            {"name": "军队文职"},
            {"name": "公安院校"},
            {"name": "书记员"},
            {"name": "网格员"},
            {"name": "辅警协警"},
            {"name": "社区工作"},
            {"name": "选调生"},
            {"name": "其他"}
        ]
    },
    {
        "name": "其他",
        "children": [
            {"name": "未分类"}
        ]
    }
]


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"未捕获的异常: {str(exc)}", exc_info=True)
    return create_error_response(500, "服务器内部错误")


def clean_text(text: Union[str, float, int]) -> str:
    if pd.isna(text):
        return ""
    text = str(text).strip()
    return '\n'.join(line.strip() for line in text.splitlines() if line.strip())


def normalize_column_names(df_columns: List[str]) -> Dict[str, str]:
    column_mapping = {}
    standard_names = {
        'question_type': ['题型', '题目类型', '类型', '题种', '类别', '题目类别', '试题类型', '问题类型', '问题类别', 'question type', '题型分类', '题目种类', 'kind', 'category', '题型类别', '题目性质', '试题种类', 'type', '题目形式', '题型代号', 'q_type', '题目分类'],
        'question_text': ['题干', '题目内容', '题目', '试题正文', '正文', '题目正文', '问题描述', '试题内容', '问题内容', 'question', 'text', '题目描述', '题目陈述', '试题题目', '题目文字', '题目', 'question text', '题目主体', 'q_text', '题目', '问题', '题目信息', '试题描述', '试题'],
        'options': ['选项', '题目选项', '试题选项', '选择项', '备选答案', '候选答案', '候选项', 'choices', 'options', '备选项', '选项内容', '选择内容', 'option', '候选内容', '选项列表', '选项集合', 'opts', '备选方案', '选项信息', '可选项'],
        'answer': ['答案', '题目答案', '正确答案', '试题答案', '标准答案', '参考答案', 'answer', 'key', '正确答案', 'right answer', 'solution', 'key answer', '正解', '答案内容', 'ans', '标准解答', '正确选项', '答案选项', '结果', '输出结果', '预期答案'],
        'explanation': ['解析', '题目解析', '答案解析', '试题解析', '解释', '详解', '题目详解', '答案解释', '解答过程', '解析说明', 'explanation', 'analysis', 'reasoning', '解题思路', '解析内容', '解析文字', '说明', '解题过程', '解题步骤', '解析详情', 'exp', '解题分析', '解题说明', '题目讲解'],
        'question_id': ['题号', '题目编号', '题目序号', '序号', '试题编号', '试题序号', '编号', 'id', 'question id', 'qid', '题目ID', '试题ID', '问题编号', '问题序号', '序号', 'number', '题目标识', '试题标识', '题目代码', '试题号码', '题目索引', 'index', '题目标识符', '试题编号', '题目流水号'],
        'difficulty': ['难度', '题目难度', '试题难度', '难度等级', '难易程度', 'difficulty', '难度系数', '难度值', '难易度', '难度级别', 'difficulty level', '题目难易', '试题难易', '难易', '难易程度', '难度评价', 'd_level', '难易等级']
    }

    for col in df_columns:
        col_clean = clean_text(col)
        found = False
        for standard, aliases in standard_names.items():
            if col_clean in aliases:
                column_mapping[standard] = col
                found = True
                break
        if not found and col.startswith('选项'):
            column_mapping.setdefault('option_columns', []).append(col)

    return column_mapping


def process_options(options: Union[str, List], question_type: str) -> List[str]:
    if question_type == '判断题':
        return JUDGE_OPTIONS

    if isinstance(options, str):
        if '$;$' in options:
            options = [opt.strip()
                       for opt in options.split('$;$') if opt.strip()]
        else:
            options = [options] if options.strip() else []
    elif not isinstance(options, (list, tuple)):
        options = []

    return [clean_text(opt) for opt in options if opt and str(opt).strip()]


def process_answer(answer: str, question_type: str) -> str:
    answer = clean_text(answer)
    if question_type == '判断题':
        return ANSWER_MAPPING['判断题'].get(answer, answer)
    return answer


def validate_question(row: Dict, question_id: int) -> Optional[str]:
    if not row.get('question_type'):
        return "Missing question type"
    if not row.get('question_text'):
        return "Missing question text"
    if row['question_type'] != '判断题' and not row.get('options'):
        return "Missing options"
    if not row.get('answer'):
        return "Missing answer"
    return None


def process_data_sync(filepath: str, bank_id: int) -> Tuple[int, int, List[Dict], List[Dict]]:
    error_details = []
    questions = []
    success_count = 0

    try:
        try:
            file_extension = os.path.splitext(filepath)[1].lower()
            if file_extension == '.csv':
                df = pd.read_csv(filepath, header=None)  # 先不设置表头
            elif file_extension in ['.xls', '.xlsx']:
                df = pd.read_excel(filepath, header=None)  # 先不设置表头
            else:
                error_details.append(
                    {'error': f"Unsupported file format: {file_extension}"})
                return (ERROR_CODES['OTHER_ERROR'], 0, error_details, [])
        except Exception as e:
            error_details.append({'error': f"Failed to read file: {str(e)}"})
            return (ERROR_CODES['OTHER_ERROR'], 0, error_details, [])

        # 自动检测数据开始行和列名
        data_start_row = 0
        column_headers = []

        # 寻找包含有效列名的行
        for i in range(min(10, len(df))):  # 检查前10行
            row_values = df.iloc[i].dropna().astype(str).str.strip()
            if len(row_values) >= 3:  # 至少要有3列才可能是有效表头
                # 检查是否包含常见的关键词
                header_keywords = ['题', '选项', '答案', '解析', '类型', '难度']
                keyword_count = sum(1 for val in row_values if any(
                    keyword in val for keyword in header_keywords))
                if keyword_count >= 2:  # 至少包含2个关键词
                    data_start_row = i
                    column_headers = row_values.tolist()
                    break

        # 如果没有找到表头，使用第一行
        if not column_headers and len(df) > 0:
            column_headers = df.iloc[0].astype(str).str.strip().tolist()
            data_start_row = 0

        # 重新读取文件，跳过表头之前的所有行
        try:
            if file_extension == '.csv':
                df = pd.read_csv(filepath, header=data_start_row)
            elif file_extension in ['.xls', '.xlsx']:
                df = pd.read_excel(filepath, header=data_start_row)
        except Exception as e:
            error_details.append(
                {'error': f"Failed to read file with detected header: {str(e)}"})
            return (ERROR_CODES['OTHER_ERROR'], 0, error_details, [])

        # 清理数据
        df = df.map(lambda x: pd.NA if pd.isna(x) or str(
            x).strip() == '' else clean_text(x))
        df = df.fillna('')
        df['_excel_row'] = range(
            data_start_row + 2, len(df) + data_start_row + 2)

        column_mapping = normalize_column_names(df.columns)

        required = ['question_type', 'question_text', 'answer']
        missing = [col for col in required if col not in column_mapping]
        if missing:
            error_details.append({
                'error': f"Missing required columns: {', '.join(missing)}"
            })
            return (ERROR_CODES['MISSING_REQUIRED_COLUMN'], 0, error_details, [])

        df = df.rename(
            columns={v: k for k, v in column_mapping.items() if k != 'option_columns'})

        if 'question_id' not in df.columns:
            df['question_id'] = range(1, len(df)+1)
        else:
            try:
                null_ids = df['question_id'] == ''
                if null_ids.any():
                    max_id = df['question_id'].replace(
                        '', '0').astype(float).astype(int).max()
                    df.loc[null_ids, 'question_id'] = range(
                        max_id+1, max_id+1+null_ids.sum())
                df['question_id'] = df['question_id'].astype(float).astype(int)
                if df['question_id'].duplicated().any():
                    dup_ids = df['question_id'][df['question_id'].duplicated()
                                                ].unique()
                    error_details.append({
                        'error': f"Duplicate question IDs found: {', '.join(map(str, dup_ids))}"
                    })
                    return (ERROR_CODES['DUPLICATE_QUESTION_IDS'], 0, error_details, [])
            except ValueError:
                error_details.append({'error': "Invalid question ID format"})
                return (ERROR_CODES['INVALID_QUESTION_ID'], 0, error_details, [])

        def map_question_type(raw_type):
            raw_type = clean_text(raw_type)
            for standard, aliases in VALID_QUESTION_TYPES.items():
                if raw_type in aliases:
                    return standard
            return None

        df['question_type'] = df['question_type'].apply(map_question_type)
        invalid_types = df['question_type'].isna()
        if invalid_types.any():
            invalid_rows = df[invalid_types]
            for _, row in invalid_rows.iterrows():
                error_details.append({
                    'row': row['_excel_row'],
                    'question_id': row['question_id'],
                    'error': f"Unrecognized question type: {row['question_type']}"
                })

        valid_df = df[df['question_type'].isin(VALID_QUESTION_TYPES.keys())]
        if valid_df.empty:
            error_details.append({'error': "No valid questions found"})
            return (ERROR_CODES['NO_VALID_QUESTIONS'], 0, error_details, [])

        for _, row in valid_df.iterrows():
            try:
                question_id = int(row['question_id'])
                question_text = row['question_text']

                options = []
                if 'option_columns' in column_mapping:
                    for opt_col in column_mapping['option_columns']:
                        option_text = str(row[opt_col]) if pd.notna(
                            row[opt_col]) else ""
                        if option_text.strip():
                            options.append(option_text.strip())
                else:
                    options = row.get('options', [])

                processed_options = process_options(
                    options, row['question_type'])

                answer = process_answer(row['answer'], row['question_type'])

                validation_error = validate_question({
                    'question_type': row['question_type'],
                    'question_text': question_text,
                    'options': processed_options,
                    'answer': answer,
                    'explanation': row.get('explanation', '')
                }, question_id)

                if validation_error:
                    raise ValueError(validation_error)

                questions.append({
                    'bank_id': bank_id,
                    'question_id': question_id,
                    'question_type': row['question_type'],
                    'question_text': question_text,
                    'options': json.dumps(processed_options, ensure_ascii=False),
                    'answer': answer,
                    'explanation': clean_text(row.get('explanation', ''))
                })
                success_count += 1

            except Exception as e:
                error_details.append({
                    'row': row['_excel_row'],
                    'question_id': row.get('question_id', ''),
                    'error': str(e)
                })
                continue

        if success_count == 0:
            error_details.append({'error': "No valid questions to save"})
            return (ERROR_CODES['NO_VALID_QUESTIONS'], 0, error_details, [])

        return (0, success_count, error_details, questions)

    except Exception as e:
        error_details.append({'error': f"Unexpected error: {str(e)}"})
        return (ERROR_CODES['OTHER_ERROR'], 0, error_details, [])


async def save_to_database(questions: List[Dict], bank_id: int) -> bool:
    try:
        pool = await Database.get_pool()
        async with pool.acquire() as conn:
            async with conn.cursor() as cursor:
                try:
                    # 删除旧数据
                    await cursor.execute("DELETE FROM questions WHERE bank_id = %s", (bank_id,))

                    # 批量插入新数据
                    for q in questions:
                        await cursor.execute("""
                            INSERT INTO questions 
                            (bank_id, question_id, question_type, question_text, options, answer, basis, upload_time)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, UNIX_TIMESTAMP())
                        """, (
                            q['bank_id'], q['question_id'], q['question_type'],
                            q['question_text'], q['options'], q['answer'],
                            q['explanation']
                        ))

                    # 提交事务
                    await conn.commit()
                    logger.info(f"成功插入 {len(questions)} 道题目到题库 {bank_id}")
                    return True

                except Exception as e:
                    # 回滚事务
                    await conn.rollback()
                    logger.error(f"数据库插入失败: {str(e)}")
                    return False

    except Exception as e:
        logger.error(f"获取数据库连接失败: {str(e)}")
        return False


def replace_images_with_text(input_text: str) -> str:
    return re.sub(r'<img[^>]*src="[^"]*"[^>]*>', "[图片]", input_text)


async def verify_bank_access(
    bank_id: int,
    wx_openId: str,
    conn: aiomysql.Connection
) -> Tuple[Optional[Dict], Optional[JSONResponse]]:
    """
    验证用户对题库的访问权限
    返回 (题库信息, None) 如果有权访问，否则 (None, 错误响应)
    """
    async with conn.cursor(DictCursor) as cursor:
        await cursor.execute("SELECT * FROM questionBank WHERE id = %s", (bank_id,))
        bank = await cursor.fetchone()

    if not bank:
        return None, create_error_response(404, "题库不存在")

    share_mode = bank['share_mode']
    owner_id = bank['wx_openId']

    if share_mode == 2:  # 公开分享
        return bank, None

    if share_mode == 0:  # 私有题库
        if owner_id != wx_openId:
            return None, create_error_response(403, "禁止访问")
        return bank, None

    if share_mode == 1:  # 加密分享
        if owner_id == wx_openId:
            return bank, None
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute(
                "SELECT * FROM qbShares WHERE bank_id = %s AND wx_openId = %s",
                (bank_id, wx_openId)
            )
            if not await cursor.fetchone():
                return None, create_error_response(403, "无权访问，请先解锁")
        return bank, None

    return None, create_error_response(403, "未知的分享模式")


@app.get("/")
async def index(request: Request):
    current_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    addr = request.headers.get("X-Forwarded-For", request.client.host)
    return f"Hello! Your IP is {addr}, Current Time: {current_time}"


@app.get("/get_question")
async def get_question(
    bank_id: int = Query(..., description="题库ID"),
    question_id: int = Query(..., description="题目ID"),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = """
                SELECT question_text, question_type, options, answer, basis
                FROM questions 
                WHERE bank_id = %s AND question_id = %s
            """
            await cursor.execute(query, (bank_id, question_id))
            question = await cursor.fetchone()

        if question:
            return JSONResponse({
                "code": 200,
                "message": "请求成功",
                "data": {
                    "question_text": question["question_text"],
                    "question_type": question["question_type"],
                    "options": json.loads(question["options"]),
                    "answer": question["answer"],
                    "basis": question["basis"]
                }
            })
        else:
            return create_error_response(404, "Question not found")

    except Exception as e:
        logger.error(f"获取题目失败: {str(e)}")
        return create_error_response(500, "服务器内部错误")


@app.post("/check_answer")
async def check_answer(
    request: CheckAnswerRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = """
                SELECT answer, basis, difficulty, 
                       (SELECT COUNT(*) FROM questionAttempts 
                        WHERE bank_id = %s AND question_id = %s) as total_attempts,
                       (SELECT COUNT(*) FROM questionAttempts 
                        WHERE bank_id = %s AND question_id = %s AND is_correct = 0) as wrong_attempts
                FROM questions
                WHERE bank_id = %s AND question_id = %s
            """
            await cursor.execute(query, (request.bank_id, request.question_id,
                                         request.bank_id, request.question_id,
                                         request.bank_id, request.question_id))
            result = await cursor.fetchone()

        if not result:
            return create_error_response(404, "题目不存在")

        is_correct = str(result["answer"]).strip() == str(
            request.answer).strip()
        total_attempts = result["total_attempts"] or 0
        wrong_attempts = result["wrong_attempts"] or 0

        if request.wx_openId:
            try:
                async with conn.cursor() as cursor:
                    await cursor.execute("""
                        INSERT INTO questionAttempts 
                        (bank_id, question_id, wx_openId, user_answer, is_correct, attempt_time)
                        VALUES (%s, %s, %s, %s, %s, UNIX_TIMESTAMP())
                    """, (request.bank_id, request.question_id, request.wx_openId,
                          request.answer, int(is_correct)))
                    await conn.commit()
            except Exception as e:
                await conn.rollback()
                logger.error(f"记录答题日志失败: {e}")

        new_total = total_attempts + 1
        new_wrong = wrong_attempts + (0 if is_correct else 1)
        error_rate = int((new_wrong / new_total) * 100) if new_total > 0 else 0

        async with conn.cursor() as cursor:
            await cursor.execute("""
                UPDATE questions 
                SET difficulty = %s 
                WHERE bank_id = %s AND question_id = %s
            """, (error_rate, request.bank_id, request.question_id))
            await conn.commit()

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {
                "correct": is_correct,
                "correct_answer": result["answer"],
                "basis": result["basis"]
            }
        })

    except Exception as e:
        await conn.rollback()
        logger.error(f"检查答案失败: {str(e)}")
        return create_error_response(500, "服务器内部错误")


@app.get("/search_question")
async def search_question(
    bank_id: int = Query(..., description="题库ID"),
    query: str = Query(..., description="搜索关键词"),
    search_type: str = Query("text", description="搜索类型: text, option, all"),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        if search_type not in ['text', 'option', 'all']:
            return create_error_response(400, "search_type 参数无效")

        search_pattern = f"%{query}%"
        params = [bank_id, search_pattern]

        if search_type == 'text':
            sql = """
                SELECT question_id, question_text, question_type, options, basis, answer
                FROM questions
                WHERE bank_id = %s AND question_text LIKE %s
            """
        elif search_type == 'option':
            sql = """
                SELECT question_id, question_text, question_type, options, basis, answer
                FROM questions
                WHERE bank_id = %s AND options LIKE %s
            """
        else:
            sql = """
                SELECT question_id, question_text, question_type, options, basis, answer
                FROM questions
                WHERE bank_id = %s AND (question_text LIKE %s OR options LIKE %s)
            """
            params.append(search_pattern)

        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute(sql, params)
            results = await cursor.fetchall()

        formatted_results = []
        for row in results:
            try:
                options = json.loads(row.get('options', '[]'))
            except:
                options = []

            formatted_results.append({
                "question_id": row["question_id"],
                "question_text": row["question_text"],
                "question_type": row["question_type"],
                "options": options,
                "basis": row['basis'],
                "answer": row['answer']
            })

        if formatted_results:
            return JSONResponse({
                "code": 200,
                "message": "请求成功",
                "data": formatted_results
            })
        else:
            return create_error_response(404, "未找到匹配的题目")

    except Exception as e:
        logger.error(f"搜索题目失败: {str(e)}")
        return create_error_response(500, "搜索失败")


async def process_upload_async(filepath: str, bank_id: int):
    try:
        logger.info(f"开始处理题库文件: {filepath}, bank_id: {bank_id}")

        # 同步处理数据
        loop = asyncio.get_event_loop()
        error_code, success_count, error_details, questions = await loop.run_in_executor(
            thread_pool, process_data_sync, filepath, bank_id
        )

        # 异步保存到数据库
        if error_code == 0 and success_count > 0:
            db_success = await save_to_database(questions, bank_id)
            if not db_success:
                error_code = ERROR_CODES['OTHER_ERROR']

        # 获取数据库连接池
        pool = await Database.get_pool()
        async with pool.acquire() as conn:
            async with conn.cursor() as cursor:
                try:
                    if error_code == 0 and success_count > 0:
                        # 处理成功，更新题库状态和统计信息
                        await cursor.execute("""
                            UPDATE questionBank 
                            SET status = 1, 
                                version = version + 1, 
                                upload_time = UNIX_TIMESTAMP()
                            WHERE id = %s
                        """, (bank_id, ))
                        logger.info(
                            f"题库 {bank_id} 处理成功，成功插入 {success_count} 道题目")
                    else:
                        # 处理失败，记录错误信息
                        await cursor.execute("""
                            UPDATE questionBank 
                            SET status = %s 
                            WHERE id = %s
                        """, (
                            error_code,
                            bank_id
                        ))
                        logger.error(
                            f"题库 {bank_id} 处理失败，错误码: {error_code}, 错误数: {len(error_details)}")

                    await conn.commit()

                except Exception as e:
                    await conn.rollback()
                    logger.error(f"更新题库状态失败: {str(e)}")

    except Exception as e:
        logger.error(f"处理上传文件过程中发生未预期错误: {str(e)}")

    # finally:
    #     # 清理临时文件
    #     try:
    #         if os.path.exists(filepath):
    #             os.remove(filepath)
    #             logger.info(f"已清理临时文件: {filepath}")
    #     except Exception as e:
    #         logger.warning(f"清理临时文件失败: {str(e)}")


@app.post("/bank/upload")
async def upload_file(
    background_tasks: BackgroundTasks,
    wx_openId: str = Form(...),
    qb_name: str = Form(...),
    primary_outline: str = Form(...),
    secondary_outline: str = Form(...),
    share_mode: int = Form(..., ge=0, le=2),
    encrypt_key: Optional[str] = Form(None),
    file: UploadFile = File(...)
):
    try:
        # 验证文件格式
        if not file.filename.lower().endswith(('.xls', '.xlsx', '.csv')):
            return create_error_response(400, "不支持的文件格式，请上传 Excel 或 CSV 文件")

        # 验证文件大小（最大50MB）
        file.file.seek(0, 2)  # 移动到文件末尾
        file_size = file.file.tell()
        file.file.seek(0)  # 重置文件指针
        if file_size > 50 * 1024 * 1024:
            return create_error_response(400, "文件大小不能超过50MB")

        # 生成唯一文件名
        timestamp = int(time.time())
        file_extension = file.filename.rsplit('.', 1)[1].lower()
        safe_qb_name = re.sub(r'[^\w\u4e00-\u9fff-]',
                              '_', qb_name)  # 清理文件名中的特殊字符
        filename = f"{wx_openId}_{safe_qb_name}_{timestamp}.{file_extension}"
        filepath = os.path.join(UPLOAD_FOLDER, filename)

        # 保存上传的文件
        try:
            contents = await file.read()
            async with aiofiles.open(filepath, 'wb') as f:
                await f.write(contents)
            logger.info(f"文件保存成功: {filename}, 大小: {len(contents)} bytes")
        except Exception as e:
            logger.error(f"文件保存失败: {str(e)}")
            return create_error_response(500, "文件保存失败")

        # 创建题库记录
        pool = await Database.get_pool()
        async with pool.acquire() as conn:
            async with conn.cursor() as cursor:
                try:
                    await cursor.execute("""
                        INSERT INTO questionBank 
                        (wx_openId, qb_name, primary_outline, secondary_outline, 
                         share_mode, encrypt_key, upload_time, status) 
                        VALUES (%s, %s, %s, %s, %s, %s, UNIX_TIMESTAMP(), 0)
                    """, (
                        wx_openId, qb_name, primary_outline, secondary_outline,
                        share_mode, encrypt_key
                    ))
                    bank_id = cursor.lastrowid
                    await conn.commit()
                    logger.info(f"题库记录创建成功，bank_id: {bank_id}")

                except Exception as e:
                    await conn.rollback()
                    # 清理已保存的文件
                    # try:
                    #     if os.path.exists(filepath):
                    #         os.remove(filepath)
                    # except:
                    #     pass
                    logger.error(f"创建题库记录失败: {str(e)}")
                    return create_error_response(500, "创建题库记录失败")

        # 启动后台处理任务
        background_tasks.add_task(process_upload_async, filepath, bank_id)

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {
                "bank_id": bank_id,
                "filename": filename,
                "upload_time": timestamp
            }
        })

    except Exception as e:
        logger.error(f"文件上传接口异常: {str(e)}")
        return create_error_response(500, "文件上传处理异常")


@app.get("/banks")
async def get_banks(
    primary_outline: str = Query(...),
    secondary_outline: str = Query(...),
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = """
                SELECT 
                    id, qb_name, qb_question_sum, 
                    wx_openId, share_mode, version, upload_time
                FROM 
                    questionBank 
                WHERE 
                    status = 1
                    AND primary_outline = %s
                    AND secondary_outline = %s
                    AND (share_mode != 0 OR wx_openId = %s)
                ORDER BY qb_name COLLATE utf8mb4_unicode_ci
            """
            await cursor.execute(query, (primary_outline, secondary_outline, wx_openId))
            banks = await cursor.fetchall()

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": banks
        })

    except Exception as e:
        logger.error(f"获取题库列表失败: {str(e)}")
        return create_error_response(500, "获取题库列表失败")


@app.get("/bank/get_details")
async def get_bank_detail(
    bank_id: int = Query(...),
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        bank, error_response = await verify_bank_access(bank_id, wx_openId, conn)
        if error_response:
            return error_response

        detail = {
            "code": 200,
            "message": "请求成功",
            "data": {
                "qb_name": bank['qb_name'],
                "wx_openId": bank['wx_openId'],
                "qb_question_sum": bank['qb_question_sum'],
                "qb_scq_sum": bank['qb_scq_sum'],
                "qb_mcq_sum": bank['qb_mcq_sum'],
                "qb_tof_sum": bank['qb_tof_sum'],
                "share_mode": bank['share_mode'],
                "upload_time": bank['upload_time'],
                "version": bank['version']
            }
        }
        return JSONResponse(detail)

    except Exception as e:
        logger.error(f"获取题库详情失败: {str(e)}")
        return create_error_response(500, "获取题库详情失败")


@app.get("/bank/get_config")
async def get_exam_config(
    bank_id: int = Query(...),
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        bank, error_response = await verify_bank_access(bank_id, wx_openId, conn)
        if error_response:
            return error_response

        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT question_id FROM questions WHERE bank_id = %s AND question_type = '单选题'", (bank_id,))
            scq_ids = [row['question_id'] for row in await cursor.fetchall()]

            await cursor.execute("SELECT question_id FROM questions WHERE bank_id = %s AND question_type = '多选题'", (bank_id,))
            mcq_ids = [row['question_id'] for row in await cursor.fetchall()]

            await cursor.execute("SELECT question_id FROM questions WHERE bank_id = %s AND question_type = '判断题'", (bank_id,))
            tof_ids = [row['question_id'] for row in await cursor.fetchall()]

        exam_config = {
            "code": 200,
            "message": "请求成功",
            "data": {
                "qb_name": bank['qb_name'],
                "version": bank['version'],
                "qb_question_sum": bank['qb_question_sum'],
                "qb_scq_sum": bank['qb_scq_sum'],
                "qb_mcq_sum": bank['qb_mcq_sum'],
                "qb_tof_sum": bank['qb_tof_sum'],
                "exam_total_score": bank['exam_total_score'],
                "exam_passing_score": bank['exam_passing_score'],
                "exam_question_sum": bank['exam_question_sum'],
                "exam_scq_num": bank['exam_scq_num'],
                "exam_scq_score": bank['exam_scq_score'],
                "exam_mcq_num": bank['exam_mcq_num'],
                "exam_mcq_score": bank['exam_mcq_score'],
                "exam_tof_num": bank['exam_tof_num'],
                "exam_tof_score": bank['exam_tof_score'],
                "scq_ids": scq_ids,
                "mcq_ids": mcq_ids,
                "tof_ids": tof_ids
            }
        }
        return JSONResponse(exam_config)

    except Exception as e:
        logger.error(f"获取考试配置失败: {str(e)}")
        return create_error_response(500, "获取考试配置失败")


@app.post("/bank/unlock")
async def unlock_bank(
    request: BankUnlockRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT * FROM questionBank WHERE id = %s", (request.bank_id,))
            bank = await cursor.fetchone()

        if not bank:
            return create_error_response(404, "题库不存在")

        if bank['share_mode'] == 0:
            return create_error_response(400, "私有内容，无法解锁")

        if bank['share_mode'] == 1 and bank['encrypt_key'] != request.encrypt_key:
            return create_error_response(400, "解锁失败，密钥错误")

        async with conn.cursor() as cursor:
            await cursor.execute("INSERT INTO qbShares (wx_openId, bank_id, shared_time) VALUES (%s, %s, UNIX_TIMESTAMP())",
                                 (request.wx_openId, request.bank_id))
            await conn.commit()

        return JSONResponse({"code": 200, "message": "解锁成功"})

    except Exception as e:
        await conn.rollback()
        logger.error(f"解锁题库失败: {str(e)}")
        return create_error_response(500, "解锁失败")


@app.get("/my_banks")
async def get_my_banks(
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT * FROM questionBank WHERE wx_openId = %s ORDER BY upload_time DESC", (wx_openId,))
            my_banks = await cursor.fetchall()

        return JSONResponse({"code": 200, "message": "请求成功", "data": my_banks})

    except Exception as e:
        logger.error(f"获取我的题库失败: {str(e)}")
        return create_error_response(500, "获取我的题库失败")


@app.get("/upload_status/{bank_id}")
async def upload_status(
    bank_id: int = Path(..., gt=0, description="题库ID"),
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT status FROM questionBank WHERE id = %s AND wx_openId = %s", (bank_id, wx_openId))
            result = await cursor.fetchone()

        if result:
            return JSONResponse({
                "code": 200,
                "message": "请求成功",
                "data": {"bank_id": bank_id, "status": result['status']}
            })
        else:
            return create_error_response(404, "题库不存在")

    except Exception as e:
        logger.error(f"获取上传状态失败: {str(e)}")
        return create_error_response(500, "获取上传状态失败")


@app.post("/bank/setting")
async def update_bank_setting(
    request: BankUpdateRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        update_fields = []
        update_values = []

        update_fields.append("qb_name = %s")
        update_values.append(request.qb_name)

        update_fields.append("share_mode = %s")
        update_values.append(request.share_mode)

        if request.encrypt_key is not None:
            update_fields.append("encrypt_key = %s")
            update_values.append(request.encrypt_key)

        if request.primary_outline is not None:
            update_fields.append("primary_outline = %s")
            update_values.append(request.primary_outline)

        if request.secondary_outline is not None:
            update_fields.append("secondary_outline = %s")
            update_values.append(request.secondary_outline)

        update_values.append(request.bank_id)

        # 白名单验证字段名
        allowed_fields = {'qb_name', 'share_mode',
                          'encrypt_key', 'primary_outline', 'secondary_outline'}
        update_fields = [f for f in update_fields if f.split(
            '=')[0].strip() in allowed_fields]
        sql = f"UPDATE questionBank SET {', '.join(update_fields)} WHERE id = %s"

        async with conn.cursor() as cursor:
            await cursor.execute(sql, update_values)
            await conn.commit()

        return JSONResponse({"code": 200, "message": "配置更新成功"})

    except Exception as e:
        await conn.rollback()
        logger.error(f"更新题库配置失败: {str(e)}")
        return create_error_response(500, "配置更新失败")


@app.post("/bank/update_data")
async def update_bank_content(
    background_tasks: BackgroundTasks,
    bank_id: int = Form(...),
    wx_openId: str = Form(...),
    file: UploadFile = File(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        # 验证题库存在且归属用户
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT 1 FROM questionBank WHERE id = %s AND wx_openId = %s", (bank_id, wx_openId))
            if not await cursor.fetchone():
                return create_error_response(404, "题库不存在或无权操作")

        if not file.filename.lower().endswith(('.xls', '.xlsx', '.csv')):
            return create_error_response(400, "不支持的文件格式，请上传 Excel 或 CSV 文件")

        timestamp = int(time.time())
        file_extension = file.filename.rsplit('.', 1)[1].lower()
        filename = f"update_{bank_id}_{timestamp}.{file_extension}"
        filepath = os.path.join(UPLOAD_FOLDER, filename)

        contents = await file.read()
        async with aiofiles.open(filepath, 'wb') as f:
            await f.write(contents)

        background_tasks.add_task(process_upload_async, filepath, bank_id)

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {
                "bank_id": bank_id,
                "filename": filename
            }
        })

    except Exception as e:
        logger.error(f"更新题库内容失败: {str(e)}")
        return create_error_response(500, "题库更新失败")


@app.post("/bank/delete")
async def delete_bank(
    request: DeleteBankRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor() as cursor:
            await cursor.execute("DELETE FROM questionBank WHERE id = %s AND wx_openId = %s",
                                 (request.bank_id, request.wx_openId))
            await conn.commit()

            if cursor.rowcount == 0:
                return create_error_response(404, "题库不存在或无权删除")

        return JSONResponse({"code": 200, "message": "删除成功"})

    except Exception as e:
        await conn.rollback()
        logger.error(f"删除题库失败: {str(e)}")
        return create_error_response(500, "删除失败")


@app.post("/bank/update_status")
async def update_bank_status(
    request: BankStatusRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        if request.status not in [1, 2]:
            return create_error_response(400, "Invalid status")

        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute(
                "SELECT id FROM questionBank WHERE id = %s AND wx_openId = %s",
                (request.bank_id, request.wx_openId)
            )
            if not await cursor.fetchone():
                return create_error_response(403, "题库不存在或无权操作")

            await cursor.execute(
                "UPDATE questionBank SET status = %s WHERE id = %s",
                (request.status, request.bank_id)
            )
            await conn.commit()

        return JSONResponse({
            "code": 200,
            "message": "操作成功",
            "data": {
                "bank_id": request.bank_id,
                "new_status": request.status,
                "status_text": "已上架" if request.status == 1 else "已下架"
            }
        })

    except Exception as e:
        await conn.rollback()
        logger.error(f"更新题库状态失败: {str(e)}")
        return create_error_response(500, "操作失败")


@app.post("/bank/access")
async def log_access(
    request: BankAccessRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor() as cursor:
            await cursor.execute(
                "INSERT INTO qbAccessLogs (wx_openId, bank_id, access_time) VALUES (%s, %s, UNIX_TIMESTAMP())",
                (request.wx_openId, request.bank_id)
            )
            await conn.commit()

        return JSONResponse({"code": 200, "message": "访问记录增加成功"})

    except Exception as e:
        await conn.rollback()
        logger.error(f"记录访问日志失败: {str(e)}")
        return create_error_response(500, "访问记录增加失败")


@app.post("/bank/recent_used")
async def get_recent_used_banks(
    request: RecentUsedRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("""
                SELECT 
                    bank_id, 
                    MAX(access_time) as last_access_time
                FROM 
                    qbAccessLogs 
                WHERE 
                    wx_openId = %s 
                GROUP BY 
                    bank_id
                ORDER BY 
                    last_access_time DESC
                LIMIT %s
            """, (request.wx_openId, request.limit))

            recent_access = await cursor.fetchall()

        if not recent_access:
            return JSONResponse({"code": 200, "data": [], "message": "暂无访问记录"})

        recent_bank_ids = [str(item['bank_id']) for item in recent_access]
        access_times = {item['bank_id']: item['last_access_time']
                        for item in recent_access}

        in_placeholders = ','.join(['%s'] * len(recent_bank_ids))

        async with conn.cursor(DictCursor) as cursor:
            query = f"""
                SELECT 
                    id, qb_name, qb_question_sum, 
                    wx_openId, share_mode, version, upload_time
                FROM 
                    questionBank 
                WHERE 
                    id IN ({in_placeholders})
                    AND status = 1
                    AND (
                        share_mode != 0
                        OR 
                        (share_mode = 0 AND wx_openId = %s)
                    )
                ORDER BY FIELD(id, {in_placeholders})
            """

            params = recent_bank_ids + [request.wx_openId] + recent_bank_ids
            await cursor.execute(query, params)
            banks = await cursor.fetchall()

        for bank in banks:
            bank['last_access_time'] = access_times[bank['id']]

        banks.sort(key=lambda x: access_times[x['id']], reverse=True)

        return JSONResponse({
            "code": 200,
            "data": banks,
            "message": f"获取最近{len(banks)}个题库成功"
        })

    except Exception as e:
        logger.error(f"获取最近使用题库失败: {str(e)}")
        return create_error_response(500, "获取最近使用题库失败")


@app.post("/bank/search")
async def search_banks(
    request: SearchBanksRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        if request.keyword.isdigit():
            async with conn.cursor(DictCursor) as cursor:
                await cursor.execute("""
                    SELECT 
                        id, qb_name, qb_question_sum, 
                        wx_openId, share_mode, version, upload_time
                    FROM questionBank
                    WHERE id = %s AND status = 1
                    AND (share_mode != 0 OR (share_mode = 0 AND wx_openId = %s))
                    LIMIT 1
                """, (int(request.keyword), request.wx_openId))
                exact_match = await cursor.fetchone()
                if exact_match:
                    return JSONResponse({
                        "code": 200,
                        "data": [exact_match]
                    })

        search_pattern = f"%{request.keyword}%"

        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("""
                SELECT 
                    id, qb_name, qb_question_sum, 
                    wx_openId, share_mode, version, upload_time
                FROM 
                    questionBank
                WHERE 
                    status = 1 
                    AND (qb_name LIKE %s)
                    AND (share_mode != 0 OR (share_mode = 0 AND wx_openId = %s))
                ORDER BY 
                    upload_time DESC
                LIMIT 20
            """, (search_pattern, request.wx_openId))

            banks = await cursor.fetchall()

        return JSONResponse({
            "code": 200,
            "data": banks
        })

    except Exception as e:
        logger.error(f"搜索题库失败: {str(e)}")
        return create_error_response(500, "搜索失败")


@app.get("/bank/shared")
async def get_shared_records(
    wx_openId: str = Query(...),
    bank_id: int = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            await cursor.execute("SELECT COUNT(*) as shared_count FROM qbShares WHERE bank_id = %s", (bank_id,))
            result = await cursor.fetchone()

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {"shared_count": result['shared_count']}
        })

    except Exception as e:
        logger.error(f"获取共享记录失败: {str(e)}")
        return create_error_response(500, "获取共享记录失败")


@app.get("/bank/get_version")
async def get_bank_version(
    bank_id: int = Query(...),
    wx_openId: str = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        bank, error_response = await verify_bank_access(bank_id, wx_openId, conn)
        if error_response:
            return error_response

        if bank['status'] != 1:
            return create_error_response(404, "题库不可用")

        return JSONResponse({
            "code": 200,
            "data": {
                "version": bank['version'],
                "qb_name": bank['qb_name']
            }
        })

    except Exception as e:
        logger.error(f"获取题库版本失败: {str(e)}")
        return create_error_response(500, "获取题库版本失败")


@app.get("/bank/top_difficult")
async def get_top_difficult_questions(
    bank_id: int = Query(...),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = """
                SELECT question_id 
                FROM questions 
                WHERE bank_id = %s 
                ORDER BY difficulty DESC 
                LIMIT 50
            """
            await cursor.execute(query, (bank_id,))
            results = await cursor.fetchall()

        question_ids = [str(item['question_id']) for item in results]

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {
                "questions": question_ids,
                "count": len(question_ids)
            }
        })

    except Exception as e:
        logger.error(f"获取高频错题数据失败: {str(e)}")
        return create_error_response(500, "获取高频错题数据失败")


@app.get("/bank/browse_questions")
async def browse_questions(
    bank_id: int = Query(...),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    question_type: Optional[str] = Query(None),
    difficulty_min: Optional[int] = Query(None, ge=0, le=100),
    difficulty_max: Optional[int] = Query(None, ge=0, le=100),
    keyword: Optional[str] = Query(None),
    sort_field: str = Query(
        "question_id", description="question_id or difficulty"),
    sort_order: str = Query("asc", description="asc or desc"),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        if sort_field not in ['question_id', 'difficulty']:
            return create_error_response(400, "排序字段无效")

        if sort_order not in ['asc', 'desc']:
            return create_error_response(400, "排序顺序无效")

        base_query = """
            SELECT 
                question_id, question_text, question_type, 
                options, difficulty, basis, answer
            FROM questions 
            WHERE bank_id = %s
        """
        params = [bank_id]

        if question_type:
            base_query += " AND question_type = %s"
            params.append(question_type)

        if difficulty_min is not None:
            base_query += " AND difficulty >= %s"
            params.append(difficulty_min)

        if difficulty_max is not None:
            base_query += " AND difficulty <= %s"
            params.append(difficulty_max)

        if keyword:
            base_query += " AND (question_text LIKE %s OR options LIKE %s)"
            params.extend([f"%{keyword}%", f"%{keyword}%"])

        async with conn.cursor(DictCursor) as cursor:
            count_query = "SELECT COUNT(*) as total FROM (" + \
                base_query + ") as t"
            await cursor.execute(count_query, params)
            total_result = await cursor.fetchone()
            total = total_result['total']
            total_pages = (total + page_size - 1) // page_size

            base_query += f" ORDER BY {sort_field} {sort_order} LIMIT %s OFFSET %s"
            offset = (page - 1) * page_size
            params.extend([page_size, offset])

            await cursor.execute(base_query, params)
            questions = await cursor.fetchall()

        formatted_questions = []
        for q in questions:
            try:
                options = json.loads(q['options']) if q['options'] else []
            except:
                options = []

            formatted_questions.append({
                "question_id": q['question_id'],
                "question_text": q['question_text'],
                "question_type": q['question_type'],
                "options": options,
                "difficulty": q['difficulty'],
                "basis": q['basis'],
                "answer": q['answer']
            })

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {
                "questions": formatted_questions,
                "pagination": {
                    "total": total,
                    "page": page,
                    "page_size": page_size,
                    "total_pages": total_pages
                }
            }
        })

    except Exception as e:
        logger.error(f"浏览题目失败: {str(e)}")
        return create_error_response(500, "浏览题目失败")


def call_ai_sync(question: dict, user_answer: str):
    question_text = replace_images_with_text(question["question_text"])
    question_type = question["question_type"]
    options = json.loads(question["options"])
    correct_answer = question["answer"]
    options_str = ", ".join(options)

    messages = [
        {
            "role": "system",
            "content": "你是一个乐于助人、学识渊博的老师，负责评估学生测验答案，帮助学生解疑答惑。",
        },
        {
            "role": "user",
            "content": f"这是一道{question_type}，题干为：{question_text}，选项有：{options_str}。正确答案为：{correct_answer}，用户的答案：{user_answer}，请简明扼要的给出分析与解释，请注意用户侧内容显示不支持Markdown格式，并且内容中不要提及选项或答案的序号，用户侧的排序不一定相同。",
        },
    ]

    try:
        response = Generation.call(
            model=settings.ai_model_name,
            api_key=settings.ai_api_key,
            messages=messages,
            seed=random.randint(1, 10000),
            result_format="message",
        )

        if response.status_code == HTTPStatus.OK:
            output = response.get("output", {})
            choices = output.get("choices", [])
            if choices:
                return choices[0]["message"]["content"]
            else:
                logger.warning("AI 响应中没有有效内容")
                return "AI 分析暂时不可用"
        else:
            logger.error(
                f"AI 服务调用失败: {response.status_code} - {response.message}")
            return "AI 分析服务暂时不可用"

    except Exception as e:
        logger.error(f"调用 AI 服务时发生异常: {str(e)}")
        return "AI 分析服务暂时不可用"


@app.post("/ask_ai")
async def ask_ai(
    request_data: AskAIRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = """
                SELECT question_text, question_type, options, answer
                FROM questions 
                WHERE bank_id = %s AND question_id = %s
            """
            await cursor.execute(query, (request_data.bank_id, request_data.question_id))
            question = await cursor.fetchone()

        if not question:
            return create_error_response(404, "Question not found")

        loop = asyncio.get_event_loop()
        response = await loop.run_in_executor(
            thread_pool,
            lambda: call_ai_sync(question, request_data.user_answer)
        )

        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": {"response": response}
        })

    except Exception as e:
        logger.error(f"AI问答失败: {str(e)}")
        return create_error_response(500, "AI问答失败")


async def handle_wechat_response(response: aiohttp.ClientResponse) -> dict:
    """处理微信API响应，支持不同的内容类型"""
    content_type = response.headers.get('Content-Type', '').lower()

    try:
        if 'application/json' in content_type:
            return await response.json()
        else:
            # 尝试解析文本响应
            text = await response.text()
            try:
                return json.loads(text)
            except json.JSONDecodeError:
                # 如果不是JSON，尝试提取错误信息
                if 'errcode' in text or 'errmsg' in text:
                    # 尝试从文本中提取键值对
                    error_data = {}
                    for match in re.finditer(r'(\w+)=["\']?([^"\']+)["\']?', text):
                        error_data[match.group(1)] = match.group(2)
                    if error_data:
                        return error_data
                # 返回原始文本作为错误信息
                return {'errcode': -1, 'errmsg': text}
    except Exception as e:
        return {'errcode': -1, 'errmsg': f'解析响应失败: {str(e)}'}


@app.post("/wxLogin")
async def wx_login(request: WxLoginRequest):
    try:
        wx_url = f"https://api.weixin.qq.com/sns/jscode2session?appid={settings.wx_app_id}&secret={settings.wx_app_secret}&js_code={request.code}&grant_type=authorization_code"

        async with aiohttp.ClientSession() as session:
            async with session.get(wx_url) as response:
                wx_data = await handle_wechat_response(response)

        # 检查微信API返回的错误码
        if "errcode" in wx_data and wx_data["errcode"] != 0:
            error_msg = wx_data.get("errmsg", "未知错误")
            logger.error(f"微信登录API返回错误: {wx_data['errcode']} - {error_msg}")
            return create_error_response(500, f"微信登录失败: {error_msg}")

        if "openid" in wx_data:
            return JSONResponse({
                "code": 200,
                "message": "请求成功",
                "data": {"openId": wx_data["openid"]}
            })
        else:
            logger.error(f"微信登录响应中缺少openid: {wx_data}")
            return create_error_response(500, "获取用户标识失败")

    except Exception as e:
        logger.error(f"微信登录失败: {str(e)}")
        return create_error_response(500, "微信登录失败")


@app.post("/saveUserData")
async def save_user_data(
    request: UserDataSaveRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            # 检查现有数据的时间戳
            query = "SELECT timestamp FROM wxUserData WHERE openId = %s"
            await cursor.execute(query, (request.openId,))
            result = await cursor.fetchone()

            if result:
                old_timestamp = result["timestamp"]
                if request.timestamp <= old_timestamp:
                    return create_error_response(400, "时间戳不是最新的，请提供更新的时间戳")

            # 插入或更新用户数据
            query = """
                INSERT INTO wxUserData (openId, userData, metadata, timestamp)
                VALUES (%s, %s, %s, %s) AS new_data
                ON DUPLICATE KEY UPDATE 
                    userData = new_data.userData, 
                    metadata = new_data.metadata, 
                    timestamp = new_data.timestamp
            """
            await cursor.execute(
                query,
                (
                    request.openId,
                    json.dumps(request.userData, ensure_ascii=False),
                    json.dumps(request.metadata, ensure_ascii=False),
                    request.timestamp,
                ),
            )
            await conn.commit()

            logger.info(
                f"用户数据保存成功: openId={request.openId}, timestamp={request.timestamp}")
            return JSONResponse({
                "code": 200,
                "message": "用户数据保存成功",
                "data": {
                    "openId": request.openId,
                    "timestamp": request.timestamp
                }
            })

    except Exception as e:
        await conn.rollback()
        logger.error(f"保存用户数据失败: openId={request.openId}, error={str(e)}")
        return create_error_response(500, "保存用户数据失败")


@app.get("/getUserData")
async def get_user_data(
    openId: str = Query(..., description="用户OpenID"),
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        async with conn.cursor(DictCursor) as cursor:
            query = "SELECT userData, timestamp FROM wxUserData WHERE openId = %s"
            await cursor.execute(query, (openId,))
            result = await cursor.fetchone()

        if result:
            try:
                user_data = json.loads(
                    result["userData"]) if result["userData"] else {}

                return JSONResponse({
                    "code": 200,
                    "message": "请求成功",
                    "data": {
                        "userData": user_data,
                        "timestamp": result["timestamp"]
                    }
                })
            except json.JSONDecodeError as e:
                logger.error(f"用户数据JSON解析失败: openId={openId}, error={str(e)}")
                return create_error_response(500, "用户数据格式错误")

        else:
            return create_error_response(404, "用户数据不存在")

    except Exception as e:
        logger.error(f"获取用户数据失败: openId={openId}, error={str(e)}")
        return create_error_response(500, "获取用户数据失败")


@app.post("/telemetry/report")
async def report_telemetry(
    request: TelemetryRequest,
    conn: aiomysql.Connection = Depends(get_db_connection)
):
    try:
        current_time = int(time.time())

        async with conn.cursor(DictCursor) as cursor:
            # 检查是否已有记录
            await cursor.execute(
                "SELECT * FROM userTelemetry WHERE wx_openId = %s AND device_id = %s",
                (request.wx_openId, request.device_id)
            )
            existing_record = await cursor.fetchone()

        async with conn.cursor() as cursor:
            if existing_record:
                # 更新现有记录
                await cursor.execute("""
                    UPDATE userTelemetry 
                    SET 
                        device_model = COALESCE(%s, device_model),
                        device_brand = COALESCE(%s, device_brand),
                        os_version = COALESCE(%s, os_version),
                        sdk_version = COALESCE(%s, sdk_version),
                        screen_width = COALESCE(%s, screen_width),
                        screen_height = COALESCE(%s, screen_height),
                        language = COALESCE(%s, language),
                        wx_version = COALESCE(%s, wx_version),
                        app_version = COALESCE(%s, app_version),
                        network_type = COALESCE(%s, network_type),
                        last_login_time = %s
                    WHERE wx_openId = %s AND device_id = %s
                """, (
                    request.device_model,
                    request.device_brand,
                    request.os_version,
                    request.sdk_version,
                    request.screen_width,
                    request.screen_height,
                    request.language,
                    request.wx_version,
                    request.app_version,
                    request.network_type,
                    current_time,
                    request.wx_openId,
                    request.device_id
                ))
            else:
                # 插入新记录
                await cursor.execute("""
                    INSERT INTO userTelemetry (
                        wx_openId, device_model, device_brand, os_version, 
                        sdk_version, screen_width, screen_height, language,
                        last_login_time, wx_version, app_version, network_type, 
                        device_id, created_time
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (
                    request.wx_openId,
                    request.device_model,
                    request.device_brand,
                    request.os_version,
                    request.sdk_version,
                    request.screen_width,
                    request.screen_height,
                    request.language,
                    current_time,
                    request.wx_version,
                    request.app_version,
                    request.network_type,
                    request.device_id,
                    current_time
                ))

            await conn.commit()

            logger.info(
                f"遥测数据上报成功: wx_openId={request.wx_openId}, device_id={request.device_id}")
            return JSONResponse({
                "code": 200,
                "message": "遥测数据上报成功",
                "data": {
                    "wx_openId": request.wx_openId,
                    "device_id": request.device_id,
                    "timestamp": current_time
                }
            })

    except Exception as e:
        await conn.rollback()
        logger.error(
            f"遥测数据上报失败: wx_openId={request.wx_openId}, error={str(e)}")
        return create_error_response(500, "遥测数据上报失败")


@app.get("/getBankCat")
async def get_categories():
    """
    获取题库分类树
    """
    try:
        return JSONResponse({
            "code": 200,
            "message": "请求成功",
            "data": category_tree
        })
    except Exception as e:
        logger.error(f"获取分类树失败: {str(e)}")
        return create_error_response(500, "获取分类信息失败")


@app.get("/download/{filename}")
async def download_file(filename: str):
    """
    下载资源文件
    """
    try:
        # 安全检查：防止目录遍历攻击
        if '..' in filename or filename.startswith('/') or '~' in filename:
            return create_error_response(403, "文件名不合法")

        # 进一步验证文件名格式
        if not re.match(r'^[a-zA-Z0-9_\-\.()\u4e00-\u9fff]+$', filename):
            return create_error_response(403, "文件名包含非法字符")

        # 使用 os.path.realpath 确保路径在允许目录内
        file_path = os.path.realpath(os.path.join(RESOURCE_FOLDER, filename))
        if not file_path.startswith(os.path.realpath(RESOURCE_FOLDER)):
            return create_error_response(403, "非法文件路径")

        # 检查文件是否存在
        if not os.path.exists(file_path):
            return create_error_response(404, "文件不存在")

        # 检查是否为文件（防止目录遍历）
        if not os.path.isfile(file_path):
            return create_error_response(403, "访问被拒绝")

        # 设置下载头信息
        return FileResponse(
            file_path,
            filename=filename,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f"attachment; filename={filename}",
                "Cache-Control": "no-cache, no-store, must-revalidate",
                "Pragma": "no-cache",
                "Expires": "0"
            }
        )

    except Exception as e:
        logger.error(f"文件下载失败: filename={filename}, error={str(e)}")
        return create_error_response(500, "文件下载失败")


@app.on_event("startup")
async def startup_event():
    logger.info(f"应用启动完成，工作进程PID: {os.getpid()}")


@app.on_event("shutdown")
async def shutdown_event():
    await Database.close_pools()
    logger.info("应用关闭完成")

if __name__ == "__main__":
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        log_level="info"
    )
