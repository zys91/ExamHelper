import tkinter as tk
from tkinter import ttk, messagebox, filedialog
import requests
import json
import os
from datetime import datetime

server_api = "https://api.example.com/"  # TODO: 替换为实际后端服务器地址

class QuestionBankManager:
    def __init__(self, server_url):
        self.server_url = server_url.rstrip('/') + '/'
        self.wx_openid = None
        self.category_tree = []
        self.my_banks = []
        
    def set_openid(self, openid):
        self.wx_openid = openid
        self.load_categories()
        self.load_my_banks()
        
    def load_categories(self):
        try:
            response = requests.get(f"{self.server_url}getBankCat")
            if response.status_code == 200:
                data = response.json()
                if data.get('code') == 200:
                    self.category_tree = data.get('data', [])
                    return True
            return False
        except Exception:
            return False
    
    def load_my_banks(self):
        if not self.wx_openid:
            return False
            
        try:
            response = requests.get(f"{self.server_url}my_banks", params={'wx_openId': self.wx_openid})
            if response.status_code == 200:
                data = response.json()
                if data.get('code') == 200:
                    self.my_banks = data.get('data', [])
                    return True
            return False
        except Exception:
            return False
    
    def upload_file(self, file_path, qb_name, share_mode, primary_outline, secondary_outline, encrypt_key=None):
        if not os.path.exists(file_path):
            return False, "文件不存在"
        
        if not self.wx_openid:
            return False, "wx_openid未设置"
        
        allowed_extensions = ['.xls', '.xlsx', '.csv']
        ext = os.path.splitext(file_path)[1].lower()
        if ext not in allowed_extensions:
            return False, f"不支持的文件类型: {ext}"
        
        if share_mode == 1 and not encrypt_key:
            return False, "加密分享需要提供密钥"
        
        url = f"{self.server_url}bank/upload"
        try:
            with open(file_path, 'rb') as f:
                files = {'file': f}
                data = {
                    'wx_openId': self.wx_openid,
                    'qb_name': qb_name,
                    'share_mode': str(share_mode),
                    'primary_outline': primary_outline,
                    'secondary_outline': secondary_outline,
                    'encrypt_key': encrypt_key or ''
                }
                response = requests.post(url, files=files, data=data)
                
                if response.status_code == 200:
                    result = response.json()
                    if result.get('code') == 200:
                        return True, "上传成功"
                    else:
                        return False, result.get('message', '上传失败')
                else:
                    return False, f"HTTP错误: {response.status_code}"
        except Exception as e:
            return False, f"上传出错: {str(e)}"
    
    def update_bank_settings(self, bank_id, qb_name, share_mode, primary_outline, secondary_outline, encrypt_key):
        if not self.wx_openid:
            return False, "wx_openid未设置"
        
        url = f"{self.server_url}bank/setting"
        try:
            data = {
                'bank_id': bank_id,
                'qb_name': qb_name,
                'share_mode': str(share_mode),
                'primary_outline': primary_outline,
                'secondary_outline': secondary_outline,
                'encrypt_key': encrypt_key or '',
                'wx_openId': self.wx_openid
            }
            response = requests.post(url, json=data)
            
            if response.status_code == 200:
                result = response.json()
                if result.get('code') == 200:
                    return True, "更新成功"
                else:
                    return False, result.get('message', '更新失败')
            else:
                return False, f"HTTP错误: {response.status_code}"
        except Exception as e:
            return False, f"更新出错: {str(e)}"
    
    def delete_bank(self, bank_id):
        if not self.wx_openid:
            return False, "wx_openid未设置"
        
        url = f"{self.server_url}bank/delete"
        try:
            data = {
                'bank_id': bank_id,
                'wx_openId': self.wx_openid
            }
            response = requests.post(url, json=data)
            
            if response.status_code == 200:
                result = response.json()
                if result.get('code') == 200:
                    return True, "删除成功"
                else:
                    return False, result.get('message', '删除失败')
            else:
                return False, f"HTTP错误: {response.status_code}"
        except Exception as e:
            return False, f"删除出错: {str(e)}"
    
    def update_bank_status(self, bank_id, status):
        if not self.wx_openid:
            return False, "wx_openid未设置"
        
        url = f"{self.server_url}bank/update_status"
        try:
            data = {
                'bank_id': bank_id,
                'wx_openId': self.wx_openid,
                'status': int(status)
            }
            response = requests.post(url, json=data)
            
            if response.status_code == 200:
                result = response.json()
                if result.get('code') == 200:
                    return True, "状态更新成功"
                else:
                    return False, result.get('message', '状态更新失败')
            else:
                return False, f"HTTP错误: {response.status_code}"
        except Exception as e:
            return False, f"状态更新出错: {str(e)}"
    
    def update_bank_data(self, bank_id, file_path):
        if not os.path.exists(file_path):
            return False, "文件不存在"
        
        if not self.wx_openid:
            return False, "wx_openid未设置"
        
        allowed_extensions = ['.xls', '.xlsx', '.csv']
        ext = os.path.splitext(file_path)[1].lower()
        if ext not in allowed_extensions:
            return False, f"不支持的文件类型: {ext}"
        
        url = f"{self.server_url}bank/update_data"
        try:
            with open(file_path, 'rb') as f:
                files = {'file': f}
                data = {
                    'wx_openId': self.wx_openid,
                    'bank_id': bank_id
                }
                response = requests.post(url, files=files, data=data)
                
                if response.status_code == 200:
                    result = response.json()
                    if result.get('code') == 200:
                        return True, "题库数据更新成功"
                    else:
                        return False, result.get('message', '题库数据更新失败')
                else:
                    return False, f"HTTP错误: {response.status_code}"
        except Exception as e:
            return False, f"题库数据更新出错: {str(e)}"

class BankManagerApp:
    def __init__(self, root):
        self.root = root
        self.root.title("题库管理工具")
        self.root.geometry("1000x700")
        self.center_window(self.root)
        
        # 初始化管理器
        self.manager = QuestionBankManager(server_api)
        
        # 加载默认openid并设置
        self.default_openid = self.load_default_openid()
        
        # 创建界面
        self.create_login_frame()
        self.create_main_frame()
        
        # 默认显示登录界面
        self.show_login_frame()
    
    def center_window(self, window, width=None, height=None):
        """居中显示窗口"""
        window.update_idletasks()
        if not width or not height:
            width = window.winfo_width()
            height = window.winfo_height()
        x = (window.winfo_screenwidth() // 2) - (width // 2)
        y = (window.winfo_screenheight() // 2) - (height // 2)
        window.geometry(f'{width}x{height}+{x}+{y}')

    def load_default_openid(self):
        """加载默认openid"""
        try:
            if os.path.exists("config.json"):
                with open("config.json", "r") as f:
                    config = json.load(f)
                    return config.get("default_openid", "")
        except:
            pass
        return ""
    
    def save_default_openid(self, openid):
        """保存默认openid"""
        try:
            with open("config.json", "w") as f:
                json.dump({"default_openid": openid}, f)
        except:
            pass
    
    def create_login_frame(self):
        self.login_frame = ttk.Frame(self.root, padding=20)
        
        # 标题
        ttk.Label(self.login_frame, text="题库管理工具", font=('Arial', 14, 'bold')).grid(row=0, column=0, columnspan=2, pady=10)
        
        # 登录表单
        ttk.Label(self.login_frame, text="wx_openid:").grid(row=1, column=0, padx=5, pady=10, sticky="e")
        self.openid_entry = ttk.Entry(self.login_frame, width=30)
        self.openid_entry.grid(row=1, column=1, padx=5, pady=10, sticky="w")
        
        # 设置默认openid
        self.openid_entry.insert(0, self.default_openid)
        
        # 记住openid复选框
        self.remember_var = tk.BooleanVar(value=bool(self.default_openid))
        ttk.Checkbutton(self.login_frame, text="记住openid", variable=self.remember_var).grid(row=2, column=1, padx=5, pady=5, sticky="w")
        
        # 按钮区域
        button_frame = ttk.Frame(self.login_frame)
        button_frame.grid(row=3, column=0, columnspan=2, pady=20)
        
        login_btn = ttk.Button(button_frame, text="登录", command=self.do_login, width=10)
        login_btn.pack(side="left", padx=10)
        
        exit_btn = ttk.Button(button_frame, text="退出", command=self.root.quit, width=10)
        exit_btn.pack(side="left", padx=10)
    
    def create_main_frame(self):
        self.main_frame = ttk.Frame(self.root)
        
        # 顶部工具栏
        toolbar = ttk.Frame(self.main_frame, padding=10)
        toolbar.pack(fill="x")
        
        self.refresh_btn = ttk.Button(toolbar, text="刷新", command=self.refresh_data)
        self.refresh_btn.pack(side="left", padx=5)
        
        self.upload_btn = ttk.Button(toolbar, text="上传新题库", command=self.show_upload_dialog)
        self.upload_btn.pack(side="left", padx=5)
        
        logout_btn = ttk.Button(toolbar, text="退出登录", command=self.do_logout)
        logout_btn.pack(side="right", padx=5)
        
        # 题库列表
        self.tree_frame = ttk.Frame(self.main_frame)
        self.tree_frame.pack(fill="both", expand=True, padx=10, pady=10)
        
        columns = ("id", "name", "category", "share_mode", "status", "upload_time")
        self.tree = ttk.Treeview(self.tree_frame, columns=columns, show="headings")
        
        self.tree.heading("id", text="ID")
        self.tree.heading("name", text="题库名称")
        self.tree.heading("category", text="分类")
        self.tree.heading("share_mode", text="分享模式")
        self.tree.heading("status", text="状态")
        self.tree.heading("upload_time", text="上传时间")
        
        self.tree.column("id", width=50, anchor="center")
        self.tree.column("name", width=150)
        self.tree.column("category", width=150)
        self.tree.column("share_mode", width=100, anchor="center")
        self.tree.column("status", width=100, anchor="center")
        self.tree.column("upload_time", width=150, anchor="center")
        
        self.tree.pack(fill="both", expand=True, side="left")
        
        # 添加滚动条
        scrollbar = ttk.Scrollbar(self.tree_frame, orient="vertical", command=self.tree.yview)
        scrollbar.pack(side="right", fill="y")
        self.tree.configure(yscrollcommand=scrollbar.set)
        
        # 绑定双击事件
        self.tree.bind("<Double-1>", self.on_tree_double_click)
    
    def do_logout(self):
        self.manager.wx_openid = None
        self.show_login_frame()
    
    def show_login_frame(self):
        self.main_frame.pack_forget()
        self.login_frame.pack(expand=True)
    
    def show_main_frame(self):
        self.login_frame.pack_forget()
        self.main_frame.pack(fill="both", expand=True)
        self.refresh_data()
    
    def do_login(self):
        openid = self.openid_entry.get().strip()
        if not openid:
            messagebox.showerror("错误", "请输入wx_openid")
            return
        
        # 根据复选框决定是否保存openid
        if self.remember_var.get():
            self.save_default_openid(openid)
        else:
            self.save_default_openid("")  # 清空保存的openid
        
        self.manager.set_openid(openid)
        if not self.manager.category_tree:
            messagebox.showerror("错误", "无法加载分类信息，请检查openid是否正确")
            return
        
        self.show_main_frame()
    
    def refresh_data(self):
        if not self.manager.wx_openid:
            return
        
        success = self.manager.load_my_banks()
        if not success:
            messagebox.showerror("错误", "刷新题库列表失败")
            return
        
        # 清空现有数据
        for item in self.tree.get_children():
            self.tree.delete(item)
        
        # 添加新数据
        share_modes = ["仅自己", "加密分享", "公开分享"]
        status_labels = ["已上传", "已发布", "已下架", "不合规(题号重复)", "不合规(无有效题型)", "不合规(未找到指定列)", "不合规(题号非数字)", "不合规(其他原因)"]
        
        for bank in self.manager.my_banks:
            primary = bank.get('primary_outline', '')
            secondary = bank.get('secondary_outline', '')
            category = f"{primary} > {secondary}" if secondary else primary
            
            upload_time = datetime.fromtimestamp(bank.get('upload_time', 0)).strftime('%Y-%m-%d %H:%M:%S')
            
            self.tree.insert("", "end", values=(
                bank.get('id', ''),
                bank.get('qb_name', ''),
                category,
                share_modes[bank.get('share_mode', 0)],
                status_labels[bank.get('status', 0)],
                upload_time
            ))
    
    def show_upload_dialog(self):
        if not hasattr(self, 'upload_dialog') or not self.upload_dialog.winfo_exists():
            self.upload_dialog = tk.Toplevel(self.root)
            self.upload_dialog.title("上传新题库")
            self.upload_dialog.geometry("500x500")
            self.center_window(self.upload_dialog, 500, 500)
            
            # 主容器
            container = ttk.Frame(self.upload_dialog, padding=20)
            container.pack(fill="both", expand=True)
            
            # 表单区域
            form_frame = ttk.Frame(container)
            form_frame.pack(fill="both", expand=True)
            
            # 题库名称
            ttk.Label(form_frame, text="题库名称:").grid(row=0, column=0, padx=5, pady=10, sticky="e")
            self.qb_name_entry = ttk.Entry(form_frame, width=30)
            self.qb_name_entry.grid(row=0, column=1, padx=5, pady=10, sticky="w")
            
            # 主分类
            ttk.Label(form_frame, text="主分类:").grid(row=1, column=0, padx=5, pady=10, sticky="e")
            self.primary_var = tk.StringVar()
            primary_options = [cat['name'] for cat in self.manager.category_tree]
            self.primary_menu = ttk.Combobox(form_frame, textvariable=self.primary_var, values=primary_options, state="readonly")
            self.primary_menu.grid(row=1, column=1, padx=5, pady=10, sticky="w")
            self.primary_var.trace_add("write", self.update_secondary_options)
            
            # 次分类
            ttk.Label(form_frame, text="次分类:").grid(row=2, column=0, padx=5, pady=10, sticky="e")
            self.secondary_var = tk.StringVar()
            self.secondary_menu = ttk.Combobox(form_frame, textvariable=self.secondary_var, state="readonly")
            self.secondary_menu.grid(row=2, column=1, padx=5, pady=10, sticky="w")
            
            # 分享模式
            ttk.Label(form_frame, text="分享模式:").grid(row=3, column=0, padx=5, pady=10, sticky="e")
            self.share_mode_var = tk.IntVar(value=0)
            share_frame = ttk.Frame(form_frame)
            share_frame.grid(row=3, column=1, padx=5, pady=10, sticky="w")
            
            ttk.Radiobutton(share_frame, text="仅自己", variable=self.share_mode_var, value=0, 
                           command=self.toggle_encrypt_key_entry).pack(side="left")
            ttk.Radiobutton(share_frame, text="加密分享", variable=self.share_mode_var, value=1, 
                           command=self.toggle_encrypt_key_entry).pack(side="left", padx=10)
            ttk.Radiobutton(share_frame, text="公开分享", variable=self.share_mode_var, value=2, 
                           command=self.toggle_encrypt_key_entry).pack(side="left")
            
            # 加密密钥容器（初始隐藏）
            self.encrypt_key_frame = ttk.Frame(form_frame)
            self.encrypt_key_frame.grid(row=4, column=0, columnspan=2, sticky="ew", pady=5)
            self.encrypt_key_frame.grid_remove()  # 初始隐藏
            
            ttk.Label(self.encrypt_key_frame, text="加密密钥:").grid(row=0, column=0, padx=5, pady=5, sticky="e")
            self.encrypt_key_entry = ttk.Entry(self.encrypt_key_frame, width=30)
            self.encrypt_key_entry.grid(row=0, column=1, padx=5, pady=5, sticky="w")
            
            # 文件选择
            ttk.Label(form_frame, text="题库文件:").grid(row=5, column=0, padx=5, pady=10, sticky="e")
            file_frame = ttk.Frame(form_frame)
            file_frame.grid(row=5, column=1, padx=5, pady=10, sticky="w")
            
            self.file_path_var = tk.StringVar()
            ttk.Entry(file_frame, textvariable=self.file_path_var, width=25, state="readonly").pack(side="left")
            ttk.Button(file_frame, text="浏览...", command=self.select_file).pack(side="left", padx=5)
            
            # 按钮区域
            button_frame = ttk.Frame(container)
            button_frame.pack(fill="x", pady=10)
            
            ttk.Button(button_frame, text="上传", command=self.do_upload).pack(side="right", padx=5)
            ttk.Button(button_frame, text="取消", command=self.upload_dialog.destroy).pack(side="right", padx=5)
        
        self.upload_dialog.deiconify()
        self.upload_dialog.lift()
    
    def toggle_encrypt_key_entry(self):
        """根据选择的分享模式显示/隐藏加密密钥输入框"""
        if self.share_mode_var.get() == 1:  # 加密分享
            self.encrypt_key_frame.grid()
        else:
            self.encrypt_key_frame.grid_remove()
    
    def update_secondary_options(self, *args):
        primary_name = self.primary_var.get()
        if not primary_name:
            return
        
        for category in self.manager.category_tree:
            if category['name'] == primary_name:
                secondary_options = [child['name'] for child in category['children']]
                self.secondary_menu['values'] = secondary_options
                if secondary_options:
                    self.secondary_var.set(secondary_options[0])
                else:
                    self.secondary_var.set('')
                break
    
    def select_file(self):
        file_path = filedialog.askopenfilename(
            title="选择题库文件",
            filetypes=[("Excel文件", "*.xls *.xlsx"), ("CSV文件", "*.csv"), ("所有文件", "*.*")]
        )
        if file_path:
            self.file_path_var.set(file_path)
    
    def do_upload(self):
        qb_name = self.qb_name_entry.get().strip()
        if not qb_name:
            messagebox.showerror("错误", "请输入题库名称")
            return
        
        if qb_name.isdigit():
            messagebox.showerror("错误", "题库名称不能是纯数字")
            return
        
        if len(qb_name) < 2:
            messagebox.showerror("错误", "题库名称至少需要2个字符")
            return
        
        primary = self.primary_var.get()
        if not primary:
            messagebox.showerror("错误", "请选择主分类")
            return
        
        secondary = self.secondary_var.get()
        
        share_mode = self.share_mode_var.get()
        encrypt_key = None
        if share_mode == 1:
            encrypt_key = self.encrypt_key_entry.get().strip()
            if not encrypt_key:
                messagebox.showerror("错误", "加密分享需要提供密钥")
                return
        
        file_path = self.file_path_var.get()
        if not file_path:
            messagebox.showerror("错误", "请选择题库文件")
            return
        
        if not os.path.exists(file_path):
            messagebox.showerror("错误", "文件不存在")
            return
        
        # 确认上传
        if not messagebox.askyesno("确认", "确定要上传题库吗？"):
            return
        
        # 执行上传
        success, message = self.manager.upload_file(
            file_path=file_path,
            qb_name=qb_name,
            share_mode=share_mode,
            primary_outline=primary,
            secondary_outline=secondary,
            encrypt_key=encrypt_key
        )
        
        if success:
            messagebox.showinfo("成功", message)
            self.refresh_data()
            self.upload_dialog.destroy()
        else:
            messagebox.showerror("错误", message)
    
    def on_tree_double_click(self, event):
        item = self.tree.selection()[0]
        values = self.tree.item(item, 'values')
        bank_id = values[0]
        
        # 查找题库详情
        bank = None
        for b in self.manager.my_banks:
            if str(b['id']) == bank_id:
                bank = b
                break
        
        if not bank:
            return
        
        # 显示管理对话框
        self.show_manage_dialog(bank)
    
    def show_manage_dialog(self, bank):
        if not hasattr(self, 'manage_dialog') or not self.manage_dialog.winfo_exists():
            self.manage_dialog = tk.Toplevel(self.root)
            self.manage_dialog.title(f"管理题库 - {bank['qb_name']}")
            self.manage_dialog.geometry("600x600")
            self.center_window(self.manage_dialog, 600, 600)
            
            # 主容器
            container = ttk.Frame(self.manage_dialog, padding=20)
            container.pack(fill="both", expand=True)
            
            # 创建Notebook
            notebook = ttk.Notebook(container)
            notebook.pack(fill="both", expand=True)
            
            # 基本信息标签页
            info_frame = ttk.Frame(notebook, padding=10)
            notebook.add(info_frame, text="基本信息")
            
            # 题库ID
            ttk.Label(info_frame, text="题库ID:").grid(row=0, column=0, padx=5, pady=10, sticky="e")
            ttk.Label(info_frame, text=str(bank['id'])).grid(row=0, column=1, padx=5, pady=10, sticky="w")
            
            # 题库名称
            ttk.Label(info_frame, text="题库名称:").grid(row=1, column=0, padx=5, pady=10, sticky="e")
            self.manage_qb_name_entry = ttk.Entry(info_frame, width=30)
            self.manage_qb_name_entry.grid(row=1, column=1, padx=5, pady=10, sticky="w")
            self.manage_qb_name_entry.insert(0, bank['qb_name'])
            
            # 分类
            ttk.Label(info_frame, text="主分类:").grid(row=2, column=0, padx=5, pady=10, sticky="e")
            self.manage_primary_var = tk.StringVar(value=bank.get('primary_outline', ''))
            primary_options = [cat['name'] for cat in self.manager.category_tree]
            self.manage_primary_menu = ttk.Combobox(info_frame, textvariable=self.manage_primary_var, 
                                                  values=primary_options, state="readonly")
            self.manage_primary_menu.grid(row=2, column=1, padx=5, pady=10, sticky="w")
            self.manage_primary_var.trace_add("write", self.update_manage_secondary_options)
            
            ttk.Label(info_frame, text="次分类:").grid(row=3, column=0, padx=5, pady=10, sticky="e")
            self.manage_secondary_var = tk.StringVar(value=bank.get('secondary_outline', ''))
            self.manage_secondary_menu = ttk.Combobox(info_frame, textvariable=self.manage_secondary_var, state="readonly")
            self.manage_secondary_menu.grid(row=3, column=1, padx=5, pady=10, sticky="w")
            
            # 设置初始次分类选项
            self.update_manage_secondary_options()
            
            # 分享模式
            ttk.Label(info_frame, text="分享模式:").grid(row=4, column=0, padx=5, pady=10, sticky="e")
            self.manage_share_mode_var = tk.IntVar(value=bank.get('share_mode', 0))
            share_frame = ttk.Frame(info_frame)
            share_frame.grid(row=4, column=1, padx=5, pady=10, sticky="w")
            
            ttk.Radiobutton(share_frame, text="仅自己", variable=self.manage_share_mode_var, value=0,
                           command=self.toggle_manage_encrypt_key).pack(side="left")
            ttk.Radiobutton(share_frame, text="加密分享", variable=self.manage_share_mode_var, value=1,
                           command=self.toggle_manage_encrypt_key).pack(side="left", padx=10)
            ttk.Radiobutton(share_frame, text="公开分享", variable=self.manage_share_mode_var, value=2,
                           command=self.toggle_manage_encrypt_key).pack(side="left")
            
            # 加密密钥容器（根据当前分享模式决定是否显示）
            self.manage_encrypt_key_frame = ttk.Frame(info_frame)
            self.manage_encrypt_key_frame.grid(row=5, column=0, columnspan=2, sticky="ew", pady=5)
            
            ttk.Label(self.manage_encrypt_key_frame, text="加密密钥:").grid(row=0, column=0, padx=5, pady=5, sticky="e")
            self.manage_encrypt_key_entry = ttk.Entry(self.manage_encrypt_key_frame, width=30)
            self.manage_encrypt_key_entry.grid(row=0, column=1, padx=5, pady=5, sticky="w")
            self.manage_encrypt_key_entry.insert(0, bank.get('encrypt_key', ''))
            
            # 初始状态根据当前分享模式设置
            self.toggle_manage_encrypt_key()
            
            # 状态
            ttk.Label(info_frame, text="状态:").grid(row=6, column=0, padx=5, pady=10, sticky="e")
            status_labels = ["已上传", "已发布", "已下架", "不合规(题号重复)", "不合规(无有效题型)", "不合规(未找到指定列)", "不合规(题号非数字)", "不合规(其他原因)"]
            ttk.Label(info_frame, text=status_labels[bank.get('status', 0)]).grid(row=6, column=1, padx=5, pady=10, sticky="w")
            
            # 上传时间
            ttk.Label(info_frame, text="上传时间:").grid(row=7, column=0, padx=5, pady=10, sticky="e")
            upload_time = datetime.fromtimestamp(bank.get('upload_time', 0)).strftime('%Y-%m-%d %H:%M:%S')
            ttk.Label(info_frame, text=upload_time).grid(row=7, column=1, padx=5, pady=10, sticky="w")
            
            # 更新题库数据标签页
            data_frame = ttk.Frame(notebook, padding=10)
            notebook.add(data_frame, text="更新题库数据")
            
            # 文件选择
            ttk.Label(data_frame, text="新题库文件:").grid(row=0, column=0, padx=5, pady=10, sticky="e")
            file_frame = ttk.Frame(data_frame)
            file_frame.grid(row=0, column=1, padx=5, pady=10, sticky="w")
            
            self.update_file_path_var = tk.StringVar()
            ttk.Entry(file_frame, textvariable=self.update_file_path_var, width=25, state="readonly").pack(side="left")
            ttk.Button(file_frame, text="浏览...", command=self.select_update_file).pack(side="left", padx=5)
            
            # 更新按钮
            ttk.Button(data_frame, text="更新题库数据", command=lambda: self.do_update_bank_data(bank['id'])).grid(row=1, column=1, pady=20, sticky="e")
            
            # 按钮区域
            button_frame = ttk.Frame(container)
            button_frame.pack(fill="x", pady=10)
            
            # 左侧状态操作按钮
            left_button_frame = ttk.Frame(button_frame)
            left_button_frame.pack(side="left")
            
            if bank.get('status') == 2:  # 已下架
                ttk.Button(left_button_frame, text="上架题库", command=lambda: self.do_update_status(bank['id'], 1)).pack(side="left", padx=5)
            elif bank.get('status') == 1:  # 已发布
                ttk.Button(left_button_frame, text="下架题库", command=lambda: self.do_update_status(bank['id'], 2)).pack(side="left", padx=5)
            ttk.Button(left_button_frame, text="删除题库", command=lambda: self.do_delete_bank(bank['id'])).pack(side="left", padx=5)
            
            # 右侧操作按钮
            right_button_frame = ttk.Frame(button_frame)
            right_button_frame.pack(side="right")
            
            ttk.Button(right_button_frame, text="保存设置", command=lambda: self.do_update_settings(bank['id'])).pack(side="left", padx=5)
            ttk.Button(right_button_frame, text="关闭", command=self.manage_dialog.destroy).pack(side="left", padx=5)
        
        self.manage_dialog.deiconify()
        self.manage_dialog.lift()
    
    def update_manage_secondary_options(self, *args):
        primary_name = self.manage_primary_var.get()
        if not primary_name:
            return
        
        for category in self.manager.category_tree:
            if category['name'] == primary_name:
                secondary_options = [child['name'] for child in category['children']]
                self.manage_secondary_menu['values'] = secondary_options
                if secondary_options:
                    # 如果当前次分类不在选项中，则设置为第一个选项
                    current_secondary = self.manage_secondary_var.get()
                    if current_secondary not in secondary_options:
                        self.manage_secondary_var.set(secondary_options[0])
                else:
                    self.manage_secondary_var.set('')
                break
    
    def toggle_manage_encrypt_key(self):
        """管理对话框中根据选择的分享模式显示/隐藏加密密钥输入框"""
        if self.manage_share_mode_var.get() == 1:  # 加密分享
            self.manage_encrypt_key_frame.grid()
        else:
            self.manage_encrypt_key_frame.grid_remove()
    
    def select_update_file(self):
        file_path = filedialog.askopenfilename(
            title="选择新题库文件",
            filetypes=[("Excel文件", "*.xls *.xlsx"), ("CSV文件", "*.csv"), ("所有文件", "*.*")]
        )
        if file_path:
            self.update_file_path_var.set(file_path)
    
    def do_update_bank_data(self, bank_id):
        file_path = self.update_file_path_var.get()
        if not file_path:
            messagebox.showerror("错误", "请选择题库文件")
            return
        
        if not os.path.exists(file_path):
            messagebox.showerror("错误", "文件不存在")
            return
        
        # 确认更新
        if not messagebox.askyesno("确认", "确定要更新题库数据吗？"):
            return
        
        # 执行更新
        success, message = self.manager.update_bank_data(bank_id, file_path)
        if success:
            messagebox.showinfo("成功", message)
            self.refresh_data()
            self.update_file_path_var.set('')
        else:
            messagebox.showerror("错误", message)
    
    def do_update_settings(self, bank_id):
        qb_name = self.manage_qb_name_entry.get().strip()
        if not qb_name:
            messagebox.showerror("错误", "请输入题库名称")
            return
        
        if qb_name.isdigit():
            messagebox.showerror("错误", "题库名称不能是纯数字")
            return
        
        if len(qb_name) < 2:
            messagebox.showerror("错误", "题库名称至少需要2个字符")
            return
        
        primary = self.manage_primary_var.get()
        if not primary:
            messagebox.showerror("错误", "请选择主分类")
            return
        
        secondary = self.manage_secondary_var.get()
        
        share_mode = self.manage_share_mode_var.get()
        encrypt_key = None
        if share_mode == 1:
            encrypt_key = self.manage_encrypt_key_entry.get().strip()
            if not encrypt_key:
                messagebox.showerror("错误", "加密分享需要提供密钥")
                return
        
        # 确认更新
        if not messagebox.askyesno("确认", "确定要更新题库配置吗？"):
            return
        
        # 执行更新
        success, message = self.manager.update_bank_settings(
            bank_id=bank_id,
            qb_name=qb_name,
            share_mode=share_mode,
            primary_outline=primary,
            secondary_outline=secondary,
            encrypt_key=encrypt_key
        )
        
        if success:
            messagebox.showinfo("成功", message)
            self.refresh_data()
            self.manage_dialog.destroy()
        else:
            messagebox.showerror("错误", message)
    
    def do_update_status(self, bank_id, status):
        action = "发布" if status == 1 else "下架"
        if not messagebox.askyesno("确认", f"确定要{action}该题库吗？"):
            return
        
        success, message = self.manager.update_bank_status(bank_id, status)
        if success:
            messagebox.showinfo("成功", message)
            self.refresh_data()
            self.manage_dialog.destroy()
        else:
            messagebox.showerror("错误", message)
    
    def do_delete_bank(self, bank_id):
        if not messagebox.askyesno("警告", "确定要永久删除该题库吗？此操作不可恢复！"):
            return
        
        success, message = self.manager.delete_bank(bank_id)
        if success:
            messagebox.showinfo("成功", message)
            self.refresh_data()
            self.manage_dialog.destroy()
        else:
            messagebox.showerror("错误", message)

if __name__ == "__main__":
    root = tk.Tk()
    app = BankManagerApp(root)
    root.mainloop()