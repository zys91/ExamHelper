Component({
  data: {
    categoryTree: [],
    wx_openId: '',
    userId: '',
    shareModes: ['仅自己', '加密分享', '公开分享'],
    status: ['已上传（下拉刷新查看结果）', '已发布', '已下架', '不合规(题号重复)', '不合规(无有效题型)', '不合规(未找到指定列)', '不合规(题号非数字)', '不合规(其他原因)'],
    selectedShareMode: '',
    selectedShareIndex: 0,
    qb_name: '',
    primary_outline: '',
    secondary_outline: '',
    encrypt_key: '',
    filePath: '',
    upload_fileName: '',
    myBanks: [],
    primaryCategoryOptions: [], // 主分类选项
    secondaryCategoryOptions: [], // 次分类选项
    showUploadModal: false,
    showManageModal: false,
    showUploadReqModal: false,
    selectedBank: null,
    selectedBankId: null,
    isRefreshing: false, // 控制刷新状态
  },

  lifetimes: {
    async attached() {
      const wx_openId = getApp().globalData.openId;
      const shortOpenId = "微信用户_" + wx_openId.slice(-6); // 获取后 6 位
      this.setData({
        wx_openId,
        userId: shortOpenId,
        categoryTree: getApp().globalData.categoryTree,
        selectedBankId: wx.getStorageSync('selectedBankId') || null,
        primaryCategoryOptions: getApp().globalData.categoryTree.map(item => item.name),
      }); // 更新数据
      this.loadMyBanks();
    }
  },

  methods: {
    // 下拉刷新回调
    onRefresh() {
      this.setData({
        isRefreshing: true
      });
      this.loadMyBanks();
      wx.showToast({
        title: '刷新成功',
        icon: 'none'
      });
      this.setData({
        isRefreshing: false
      });
    },

    // 显示上传题库弹窗
    uploadModal() {
      this.setData({
        showUploadModal: true
      });
    },

    // 关闭上传题库弹窗
    closeUploadModal() {
      this.setData({
        showUploadModal: false,
        selectedShareMode: '',
        selectedShareIndex: 0,
        qb_name: '',
        primary_outline: '',
        secondary_outline: '',
        encrypt_key: '',
        filePath: '',
        upload_fileName: '',
      });
    },

    // 输入题库名称
    inputQbName(e) {
      this.setData({
        qb_name: e.detail.value
      });
    },

    // 输入加密密钥
    inputEncryptKey(e) {
      this.setData({
        encrypt_key: e.detail.value
      });
    },

    // 选择共享模式
    changeShareMode(e) {
      const index = Number(e.detail.value);
      this.setData({
        selectedShareMode: this.data.shareModes[index], // 用于界面显示
        selectedShareIndex: index // 用于上传时发送
      });
    },

    // 选择分类
    selectCategory(e) {
      const level = e.target.dataset.level;
      const index = e.detail.value; // Get the selected index from picker
      let newOutline = this.data.primary_outline;
      let newSecondaryOutline = this.data.secondary_outline;

      if (level === "1") {
        // Update primary category
        newOutline = this.data.categoryTree[index].name;
        this.setData({
          primary_outline: newOutline,
          secondary_outline: '', // Reset secondary category
          secondaryCategoryOptions: this.data.categoryTree[index].children.map(child => child.name) // Update secondary options
        });
      } else if (level === "2") {
        // Update secondary category
        newSecondaryOutline = this.data.categoryTree.find(item => item.name === this.data.primary_outline)
          .children[index].name;
        this.setData({
          secondary_outline: newSecondaryOutline
        });
      }
    },

    // 选择文件
    chooseFile() {
      // 普通微信小程序环境
      wx.chooseMessageFile({
        count: 1, // 允许选择1个文件
        type: 'file', // 选择文件类型
        extension: ['xls', 'xlsx', 'csv'],
        success: (res) => {
          console.log('小程序端文件信息:', res);
          const file = res.tempFiles[0]; // 选择的文件
          this.handleSelectedFile(file);
        },
        fail: (err) => {
          console.error('小程序端文件选择失败', err);
        }
      });
    },

    // 处理选择的文件
    handleSelectedFile(file) {
      // 验证文件扩展名
      const fileExt = file.name.split('.').pop().toLowerCase();
      if (!['xls', 'xlsx', 'csv'].includes(fileExt)) {
        wx.showToast({
          title: '仅支持.xls/.xlsx/.csv文件',
          icon: 'none'
        });
        return;
      }

      this.setData({
        upload_fileName: file.name, // 更新按钮显示的文件名
        filePath: file.path
      });
    },

    // 提交表单前的校验
    validateName(qb_name) {
      // 1. 检查是否为空
      if (!qb_name.trim()) {
        wx.showToast({
          title: '题库名称不能为空',
          icon: 'none'
        });
        return false;
      }

      // 2. 检查是否是纯数字
      if (/^\d+$/.test(qb_name.trim())) {
        wx.showToast({
          title: '题库名称不能是纯数字',
          icon: 'none'
        });
        return false;
      }

      // 3. 其他校验（可选）
      if (qb_name.trim().length < 2) {
        wx.showToast({
          title: '题库名称至少2个字符',
          icon: 'none'
        });
        return false;
      }

      return true; // 校验通过
    },

    changeUserName() {
      const openId = this.data.wx_openId;
      // 1. 复制到剪贴板
      wx.setClipboardData({
        data: openId, // 要复制的数据
        success: () => {
          // 2. 复制成功后，显示 Toast 提示
          wx.showToast({
            title: `成功复制用户ID: ${openId}`,
            icon: 'none',
            duration: 2000
          });
        },
        fail: (err) => {
          // 复制失败时的处理
          console.error('复制失败:', err);
          wx.showToast({
            title: '复制失败',
            icon: 'none'
          });
        }
      });
    },

    // 上传文件
    uploadFile() {
      const {
        qb_name,
        selectedShareIndex,
        primary_outline,
        secondary_outline,
        encrypt_key,
        filePath,
        wx_openId
      } = this.data;

      // 校验必填项
      if (!this.validateName(qb_name)) {
        return;
      }
      if (selectedShareIndex === null || selectedShareIndex === undefined) {
        wx.showToast({
          title: '请选择分享模式',
          icon: 'none'
        });
        return;
      }
      if (!primary_outline.trim()) {
        wx.showToast({
          title: '请选择主分类',
          icon: 'none'
        });
        return;
      }
      if (!secondary_outline.trim()) {
        wx.showToast({
          title: '请选择次分类',
          icon: 'none'
        });
        return;
      }
      if (!filePath) {
        wx.showToast({
          title: '请选择文件',
          icon: 'none'
        });
        return;
      }

      // 如果是加密分享 (share_mode == 1)，则必须提供加密密钥
      if (selectedShareIndex === 1 && !encrypt_key.trim()) {
        wx.showToast({
          title: '加密分享必须提供密钥',
          icon: 'none'
        });
        return;
      }

      wx.showModal({
        title: '用户须知',
        content: `1. 用户需确保上传内容不侵犯第三方知识产权\n2. 系统不存储题目图片，请自行维护图床链接有效性\n3. 因内容违规导致的纠纷由上传者承担全部责任\n4. 禁止上传任何违法、涉密或不良信息`,
        confirmText: '同意',
        cancelText: '取消',
        success: (res) => {
          if (res.confirm) {
            // 用户确认后执行文件上传
            wx.uploadFile({
              url: getApp().globalData.server_url + 'bank/upload',
              filePath,
              name: 'file',
              formData: {
                wx_openId,
                qb_name,
                share_mode: selectedShareIndex.toString(),
                primary_outline,
                secondary_outline,
                encrypt_key
              },
              success: (res) => {
                const code = JSON.parse(res.data).code;
                if (code === 200) {
                  wx.showToast({
                    title: '上传成功',
                    icon: 'success'
                  });
                  this.loadMyBanks();
                  this.closeUploadModal();
                } else {
                  wx.showToast({
                    title: '上传失败',
                    icon: 'none'
                  });
                }
              }
            });
          }
        }
      });
    },

    // 加载用户上传的题库列表
    loadMyBanks() {
      wx.request({
        url: getApp().globalData.server_url + 'my_banks',
        method: 'GET',
        data: {
          wx_openId: this.data.wx_openId
        },
        success: (res) => {
          if (res.data.code === 200) {
            const processedBanks = res.data.data.map(bank => {
              // 处理时间格式
              let uploadTime = this.formatTime(bank.upload_time);
              return {
                ...bank,
                share_mode_label: this.data.shareModes[bank.share_mode] || "未知模式",
                status_label: this.data.status[bank.status] || "未知状态",
                upload_time_label: uploadTime
              };
            });

            this.setData({
              myBanks: processedBanks
            });
          } else {
            wx.showToast({
              title: '加载失败',
              icon: 'none'
            });
          }
        }
      });
    },

    // 格式化时间
    formatTime(timestamp) {
      const date = new Date(timestamp * 1000);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const seconds = String(date.getSeconds()).padStart(2, '0');
      return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    },

    // 显示管理题库弹窗
    manageModal(e) {
      const bankId = e.currentTarget.dataset.id;
      const selectedBank = this.data.myBanks.find(bank => bank.id === bankId);
      this.setData({
        showManageModal: true,
        selectedBank,
        selectedShareIndex: selectedBank.share_mode,
        selectedShareMode: this.data.shareModes[selectedBank.share_mode]
      });
    },

    // 关闭管理题库弹窗
    closeManageModal() {
      this.setData({
        showManageModal: false,
        qb_name: '',
        selectedShareMode: '',
        selectedShareIndex: 0,
        encrypt_key: '',
        filePath: '',
        upload_fileName: '',
      });
    },

    // 更新配置
    updateConfig() {
      let {
        selectedBank,
        qb_name,
        selectedShareIndex,
        encrypt_key,
        wx_openId,
        selectedBankId
      } = this.data;

      // 如果 qb_name 为空，则使用 selectedBank.qb_name
      if (!qb_name.trim()) {
        qb_name = selectedBank.qb_name;
      }

      // 如果 encrypt_key 为空，则使用 selectedBank.encrypt_key
      if (!encrypt_key.trim()) {
        encrypt_key = selectedBank.encrypt_key;
      }

      if (!this.validateName(qb_name)) {
        return;
      }

      // 如果选中了加密共享模式（selectedShareIndex == 1），但没有提供 encrypt_key，弹出错误提示
      if (selectedShareIndex == 1 && !encrypt_key.trim()) {
        wx.showToast({
          title: '加密共享模式需要设置密钥！',
          icon: 'none'
        });
        return;
      }

      if (selectedShareIndex != 1) {
        encrypt_key = ""
      }

      wx.request({
        url: getApp().globalData.server_url + 'bank/setting',
        method: 'POST',
        data: {
          bank_id: selectedBank.id,
          qb_name,
          share_mode: selectedShareIndex.toString(),
          encrypt_key,
          wx_openId
        },
        success: (res) => {
          if (res.data.code === 200) {
            wx.showToast({
              title: '配置更新成功',
              icon: 'success'
            });
            this.loadMyBanks();
            this.closeManageModal();
            const storageKey = `selectedBankData_${selectedBankId}`;
            const localBankData = wx.getStorageSync(storageKey);
            if (selectedBank.id === selectedBankId && localBankData.qb_name !== qb_name) {
              // 仅更新题库名称（保留其他数据）
              const updatedData = {
                ...localBankData,
                qb_name: qb_name
              };
              wx.setStorageSync(storageKey, updatedData);
            }
          } else {
            wx.showToast({
              title: '配置更新失败',
              icon: 'none'
            });
          }
        }
      });
    },

    // 更新题库
    updateBank() {
      let {
        selectedBank,
        filePath,
        wx_openId,
        selectedBankId
      } = this.data;
      const that = this;

      if (!filePath) {
        wx.showToast({
          title: '请选择文件',
          icon: 'none'
        });
        return;
      }

      wx.showModal({
        title: '用户须知',
        content: `1. 用户需确保上传内容不侵犯第三方知识产权\n2. 系统不存储题目图片，请自行维护图床链接有效性\n3. 因内容违规导致的纠纷由上传者承担全部责任\n4. 禁止上传任何违法、涉密或不良信息`,
        confirmText: '同意',
        cancelText: '取消',
        success: (res) => {
          if (res.confirm) {
            // 执行文件上传
            wx.uploadFile({
              url: getApp().globalData.server_url + 'bank/update_data',
              method: 'POST',
              filePath,
              name: 'file',
              formData: {
                wx_openId,
                bank_id: selectedBank.id,
              },
              success: (res) => {
                const code = JSON.parse(res.data).code;
                if (code === 200) {
                  wx.showToast({
                    title: '上传成功',
                    icon: 'success'
                  });
                  that.loadMyBanks();
                  that.closeManageModal();
                  if (selectedBank.id === selectedBankId) {
                    wx.setStorageSync('selectedBankId', 0);
                    that.setData({
                      selectedBankId: 0
                    });
                    wx.showToast({
                      title: '当前题库已重置，请重新选择题库',
                      icon: 'none'
                    });
                  }
                } else {
                  wx.showToast({
                    title: '上传失败',
                    icon: 'none'
                  });
                }
              }
            });
          }
        }
      });
    },

    // 删除题库
    deleteBank() {
      const that = this;
      const {
        selectedBank,
        selectedBankId,
        wx_openId
      } = this.data;

      wx.showModal({
        title: '警告',
        content: `确定要永久删除题库【${selectedBank.qb_name}】吗？此操作不可恢复！`,
        confirmColor: '#ff4d4f',
        success(res) {
          if (res.confirm) {
            wx.showLoading({
              title: '正在删除...',
              mask: true
            });

            wx.request({
              url: getApp().globalData.server_url + 'bank/delete',
              method: 'POST',
              data: {
                bank_id: selectedBank.id,
                wx_openId: wx_openId
              },
              success: (res) => {
                wx.hideLoading();
                if (res.data.code === 200) {
                  wx.showToast({
                    title: '删除成功',
                    icon: 'success',
                    duration: 2000
                  });
                  that.loadMyBanks();
                  that.closeManageModal();
                  if (selectedBank.id === selectedBankId) {
                    wx.setStorageSync('selectedBankId', 0);
                    that.setData({
                      selectedBankId: 0
                    });
                    wx.showToast({
                      title: '当前题库已重置，请重新选择题库',
                      icon: 'none'
                    });
                  }
                } else {
                  wx.showToast({
                    title: res.data.message || '删除失败',
                    icon: 'none',
                    duration: 2000
                  });
                }
              },
              fail: (err) => {
                wx.hideLoading();
                wx.showToast({
                  title: '网络错误',
                  icon: 'none',
                  duration: 2000
                });
                console.error('删除题库失败:', err);
              }
            });
          }
        }
      });
    },

    // 修改题库状态
    changeBankStatus(e) {
      const newStatus = e.currentTarget.dataset.status;
      const that = this;
      const {
        selectedBank,
        selectedBankId,
        wx_openId
      } = this.data;

      if (selectedBank.status === 1 || selectedBank.status === 2) {
        wx.showModal({
          title: '确认操作',
          content: newStatus == 1 ? '确定要上架该题库吗？' : '确定要下架该题库吗？',
          success(res) {
            if (res.confirm) {
              wx.showLoading({
                title: '处理中...'
              });
              wx.request({
                url: getApp().globalData.server_url + 'bank/update_status',
                method: 'POST',
                data: {
                  bank_id: selectedBank.id,
                  wx_openId: wx_openId,
                  status: parseInt(newStatus)
                },
                success(res) {
                  wx.hideLoading();
                  if (res.data.code === 200) {
                    wx.showToast({
                      title: '操作成功',
                      icon: 'success'
                    });
                    that.loadMyBanks();
                    that.closeManageModal();
                    if ((parseInt(newStatus) === 2) && (selectedBank.id === selectedBankId)) {
                      wx.setStorageSync('selectedBankId', 0);
                      that.setData({
                        selectedBankId: 0
                      });
                      wx.showToast({
                        title: '当前题库已重置，请重新选择题库',
                        icon: 'none'
                      });
                    }
                  } else {
                    wx.showToast({
                      title: res.data.message || '操作失败',
                      icon: 'none'
                    });
                  }
                },
                fail() {
                  wx.hideLoading();
                  wx.showToast({
                    title: '网络错误',
                    icon: 'none'
                  });
                }
              });
            }
          }
        });
      } else {
        wx.showToast({
          title: '该题库状态异常，无法进行此操作',
          icon: 'none'
        });
      }
    },

    refreshBank(e) {
      const {
        selectedBank,
        wx_openId
      } = this.data;
      const that = this;

      wx.showLoading({
        title: '查询状态中...'
      });

      wx.request({
        url: getApp().globalData.server_url + 'upload_status/' + selectedBank.id,
        method: 'GET',
        data: {
          wx_openId: wx_openId
        },
        success(res) {
          wx.hideLoading();
          if (res.data.code === 200) {
            const newStatus = res.data.data.status;
            wx.showToast({
              title: `刷新成功，当前状态: ${that.data.status[newStatus]}`,
              icon: 'none'
            });
            that.loadMyBanks();
          } else {
            wx.showToast({
              title: res.data.message || '查询状态失败',
              icon: 'none'
            });
          }
        },
        fail() {
          wx.hideLoading();
          wx.showToast({
            title: '网络错误',
            icon: 'none'
          });
        }
      });
    },

    async chooseBank() {
      const {
        wx_openId,
        selectedBank
      } = this.data;

      if (selectedBank.status === 2) {
        wx.showToast({
          title: '当前题库已下架，请先上架',
          icon: 'none'
        });
        return;
      }

      try {
        wx.showLoading({
          title: '设置中...'
        });

        // 1. Log the access
        await this.logBankAccess(wx_openId, selectedBank.id);

        // 2. Get bank config
        const bankConfig = await this.getBankConfig(wx_openId, selectedBank.id);

        // 3. Process and save
        this.processBankSelection(selectedBank.id, bankConfig);

        this.setData({
          selectedBankId: selectedBank.id
        });

        wx.hideLoading();
        this.closeManageModal();
        wx.showToast({
          title: '题库已选择',
          icon: 'success',
          duration: 1000
        });

      } catch (error) {
        wx.hideLoading();
        wx.showToast({
          title: error.message || '操作失败',
          icon: 'none'
        });
      }
    },

    async logBankAccess(wx_openId, bankId) {
      return new Promise((resolve, reject) => {
        wx.request({
          url: getApp().globalData.server_url + 'bank/access',
          method: 'POST',
          data: {
            bank_id: bankId,
            wx_openId
          },
          success: (res) => {
            if (res.data.code === 200) {
              resolve();
            } else {
              reject(new Error(res.data.message || '访问记录失败'));
            }
          },
          fail: () => {
            reject(new Error('网络错误'));
          }
        });
      });
    },

    async getBankConfig(wx_openId, bankId) {
      return new Promise((resolve, reject) => {
        wx.request({
          url: getApp().globalData.server_url + 'bank/get_config',
          method: 'GET',
          data: {
            bank_id: bankId,
            wx_openId
          },
          success: (res) => {
            if (res.data.code === 200) {
              resolve(res.data.data);
            } else {
              reject(new Error(res.data.message || '获取配置失败'));
            }
          },
          fail: () => {
            reject(new Error('网络错误'));
          }
        });
      });
    },

    processBankSelection(bankId, bankConfig) {
      try {
        // 1. 存储当前选中的题库ID
        wx.setStorageSync('selectedBankId', bankId);

        // 2. 获取本地存储的题库数据
        const storageKey = `selectedBankData_${bankId}`;
        const localBankData = wx.getStorageSync(storageKey);

        // 3. 版本比较逻辑
        if (!localBankData) {
          // 本地不存在该题库数据，直接存储
          wx.setStorageSync(storageKey, bankConfig);
        } else {
          // 本地存在数据，比较版本号
          const localVersion = parseInt(localBankData.version) || 0;
          const newVersion = parseInt(bankConfig.version) || 0;

          if (newVersion !== localVersion) {
            // 使用服务器版本，完全覆盖
            wx.setStorageSync(storageKey, bankConfig);
          } else {
            // 版本相等，比较题库名称
            if (bankConfig.qb_name !== localBankData.qb_name) {
              // 仅更新题库名称（保留其他数据）
              const updatedData = {
                ...localBankData,
                qb_name: bankConfig.qb_name
              };
              wx.setStorageSync(storageKey, updatedData);
            }
          }
        }
      } catch (error) {
        console.error('处理题库选择失败:', error);
        wx.showToast({
          title: '保存题库信息失败',
          icon: 'none'
        });
      }
    },

    showUploadRequirements() {
      this.setData({
        showUploadReqModal: true
      });
    },

    hideUploadRequirements() {
      this.setData({
        showUploadReqModal: false
      });
    },
  }
});