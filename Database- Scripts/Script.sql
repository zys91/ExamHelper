-- 创建数据库
CREATE DATABASE IF NOT EXISTS examHelper
CHARACTER SET utf8mb4 
COLLATE utf8mb4_unicode_ci;

use examHelper;

CREATE TABLE questionBank (
    id INT PRIMARY KEY AUTO_INCREMENT, -- 索引
    wx_openId VARCHAR(255) NOT NULL,   -- 上传人微信 ID
    primary_outline VARCHAR(255),   -- 主分类
    secondary_outline VARCHAR(255),   -- 次分类
    qb_name VARCHAR(255) NOT NULL,  -- 题库名称
    qb_question_sum INT DEFAULT 0,  -- 题库总题数
    qb_scq_sum INT DEFAULT 0,  -- 单选题数量
    qb_mcq_sum INT DEFAULT 0,  -- 多选题数量
    qb_tof_sum INT DEFAULT 0,  -- 判断题数量
    exam_total_score FLOAT DEFAULT 0,  -- 考试总分
	exam_passing_score FLOAT DEFAULT 0,  -- 考试及格分
	exam_question_sum INT DEFAULT 0,  -- 考试题数
	exam_scq_num INT DEFAULT 0,  -- 考试单选题数量
	exam_scq_score FLOAT DEFAULT 0, -- 考试单选题分值
	exam_mcq_num INT DEFAULT 0, -- 考试多选题数量
	exam_mcq_score FLOAT DEFAULT 0, -- 考试多选题分值
	exam_tof_num INT DEFAULT 0,  -- 考试判断题数量
	exam_tof_score FLOAT DEFAULT 0,  -- 考试判断题分值
    share_mode TINYINT NOT NULL DEFAULT 0,  -- 0=仅自己，1=加密分享，2=公开分享
    encrypt_key VARCHAR(255) DEFAULT NULL,  -- 加密密钥（仅加密分享模式需要）
    version INT DEFAULT 0,  -- 版本号，支持迭代更新
    upload_time BIGINT NOT NULL,  -- 上传时间
    status TINYINT DEFAULT 1  -- 状态 0=已上传，1=已发布，2=已下架，3=不合规(题号重复)，4=不合规(无有效题型)，5=不合规(未找到指定列)，6=不合规不合规(题号非数字)，7=不合规(其他原因)
);
CREATE TABLE questions (
    id INT PRIMARY KEY AUTO_INCREMENT,  -- 全局唯一 ID
    bank_id INT NOT NULL,  -- 题库 ID，关联 questionBank
    question_id INT NOT NULL,  -- 题库内的题目编号（从 1 开始递增）
    question_type VARCHAR(50) NOT NULL,  -- 题型：单选题,多选题,判断题
    question_text TEXT NOT NULL,  -- 题目内容
    options JSON DEFAULT NULL,  -- 选项，JSON 格式存储
    answer VARCHAR(255) NOT NULL,  -- 正确答案
    basis TEXT DEFAULT NULL,  -- 解析
    difficulty TINYINT DEFAULT 0,  -- 题目难度（错误总次数）
    upload_time BIGINT NOT NULL,  -- 题目上传时间
    FOREIGN KEY (bank_id) REFERENCES questionBank(id) ON DELETE CASCADE,
    UNIQUE KEY (bank_id, question_id)  -- 确保同一题库内的 question_id 唯一
);
CREATE TABLE wxUserData (
    openId VARCHAR(255) NOT NULL PRIMARY KEY,  -- 用户的唯一标识符	
    userData JSON NOT NULL,     -- 用户数据，以 JSON 格式存储
    metadata JSON NOT NULL,     -- 设备元数据，以 JSON 格式存储
    timestamp BIGINT NOT NULL   -- UNIX 时间戳，客户端提供
);
CREATE TABLE qbAccessLogs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    wx_openId VARCHAR(255) NOT NULL,  -- 访问者微信 ID
    bank_id INT NOT NULL,  -- 访问的题库 ID
    access_time BIGINT NOT NULL,  -- 访问时间
    FOREIGN KEY (bank_id) REFERENCES questionBank(id) ON DELETE CASCADE
);
CREATE TABLE qbShares (
    id INT PRIMARY KEY AUTO_INCREMENT,
    bank_id INT NOT NULL,  -- 共享的题库 ID
    wx_openId VARCHAR(255) NOT NULL,  -- 共享的用户
    shared_time BIGINT NOT NULL,  -- 共享时间
    FOREIGN KEY (bank_id) REFERENCES questionBank(id) ON DELETE CASCADE
);
CREATE TABLE questionAttempts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    bank_id INT NOT NULL,
    question_id INT NOT NULL,
    wx_openId VARCHAR(64) NOT NULL,
    user_answer TEXT,
    is_correct TINYINT,
    attempt_time INT,
    INDEX (bank_id, question_id),
    INDEX (wx_openId),
    FOREIGN KEY (bank_id) REFERENCES questionBank(id) ON DELETE CASCADE
);
CREATE TABLE userTelemetry (
    id INT AUTO_INCREMENT PRIMARY KEY,
    wx_openId VARCHAR(64) NOT NULL,
    device_model VARCHAR(100) NOT NULL COMMENT '设备型号',
    device_brand VARCHAR(50) COMMENT '设备品牌',
    os_version VARCHAR(50) COMMENT '操作系统版本',
    sdk_version VARCHAR(50) COMMENT '微信SDK版本',
    screen_width INT COMMENT '屏幕宽度',
    screen_height INT COMMENT '屏幕高度',
    language VARCHAR(20) COMMENT '用户语言设置',
    last_login_time INT NOT NULL COMMENT '最后登录时间(UNIX时间戳)',
    wx_version VARCHAR(20) COMMENT '微信版本',
    app_version VARCHAR(20) COMMENT '小程序版本',
    network_type VARCHAR(20) COMMENT '网络类型(wifi/4g等)',
    device_id VARCHAR(64) NOT NULL COMMENT '设备唯一标识',
    created_time INT NOT NULL COMMENT '首次记录时间(UNIX时间戳)',
    INDEX idx_wx_openId (wx_openId),
    INDEX idx_device_id (device_id),
    UNIQUE KEY uk_user_device (wx_openId, device_id)
);

-- 插入新题目时，更新题库的统计数据
DELIMITER $$  
CREATE TRIGGER after_question_insert  
AFTER INSERT ON questions  
FOR EACH ROW  
BEGIN  
    UPDATE questionBank  
    SET 
        qb_question_sum = qb_question_sum + 1,
        qb_scq_sum = qb_scq_sum + IF(NEW.question_type = '单选题', 1, 0),
        qb_mcq_sum = qb_mcq_sum + IF(NEW.question_type = '多选题', 1, 0),
        qb_tof_sum = qb_tof_sum + IF(NEW.question_type = '判断题', 1, 0)
    WHERE id = NEW.bank_id;
END $$  
DELIMITER ;  

-- 删除题目时，更新题库的统计数据
DELIMITER $$  
CREATE TRIGGER after_question_delete  
AFTER DELETE ON questions  
FOR EACH ROW  
BEGIN  
    UPDATE questionBank  
    SET 
        qb_question_sum = GREATEST(0, qb_question_sum - 1),
        qb_scq_sum = GREATEST(0, qb_scq_sum - IF(OLD.question_type = '单选题', 1, 0)),
        qb_mcq_sum = GREATEST(0, qb_mcq_sum - IF(OLD.question_type = '多选题', 1, 0)),
        qb_tof_sum = GREATEST(0, qb_tof_sum - IF(OLD.question_type = '判断题', 1, 0))
    WHERE id = OLD.bank_id;
END $$  
DELIMITER ;  

