Component({
  data: {
    categoryTree: [],
    wx_openId: '',
    shareModes: ['仅自己', '加密分享', '公开分享'],
    selectedPrimary: '',
    selectedSecondary: '',
    banks: [],
    showModal: false,
    selectedBank: null,
    password: '',
    recentBanks: [],
    selectedBankId: null,
    searchKeyword: '',
    isSearching: false,
    searchResults: []
  },
  properties: {
    searchId: Number
  },

  observers: {
    'searchId': function (searchId) {
      if (searchId && searchId !== 0) {
        console.log('接收searchId:', searchId);
        this.setData({
          searchKeyword: String(searchId)
        });
        this.onSearch();
      }
    }
  },

  lifetimes: {
    async attached() {
      this.setData({
        categoryTree: getApp().globalData.categoryTree,
        wx_openId: getApp().globalData.openId,
        selectedBankId: wx.getStorageSync('selectedBankId') || null,
      });
      this.loadRecentBanks();
    }
  },

  methods: {
    onSearchInput(e) {
      this.setData({
        searchKeyword: e.detail.value.trim()
      });
    },

    async onSearch() {
      if (!this.data.searchKeyword) {
        wx.showToast({
          title: '请输入搜索内容',
          icon: 'none'
        });
        return;
      }

      try {
        wx.showLoading({
          title: '搜索中...'
        });
        const res = await this.searchBanks(this.data.searchKeyword);
        this.setData({
          isSearching: true,
          searchResults: res.data,
          banks: res.data // 直接替换当前显示的题库列表
        });
        wx.hideLoading();
        if (res.isEmpty) {
          wx.showToast({
            title: '搜索结果为空',
            icon: 'error'
          });
        }
      } catch (error) {
        wx.hideLoading();
        wx.showToast({
          title: '搜索失败',
          icon: 'none'
        });
        console.error('搜索失败:', error);
      }
    },

    // 新增搜索API调用方法
    searchBanks(keyword) {
      return new Promise((resolve, reject) => {
        wx.request({
          url: getApp().globalData.server_url + 'bank/search',
          method: 'POST',
          data: {
            keyword: keyword,
            wx_openId: this.data.wx_openId,
          },
          success: (res) => {
            if (res.data.code === 200) {
              // 格式化数据，与原有banks格式一致
              const processedData = res.data.data.map(bank => ({
                ...bank,
                wx_openId_label: bank.wx_openId ? "微信用户_" + bank.wx_openId.slice(-6) : "未知用户",
                share_mode_label: this.data.shareModes[bank.share_mode] || "未知模式",
                upload_time_label: this.formatTime(bank.upload_time)
              }));
              resolve({
                data: processedData,
                isEmpty: processedData.length === 0
              });
            } else {
              reject(new Error(res.data.message || '搜索失败'));
            }
          },
          fail: reject
        });
      });
    },

    loadRecentBanks() {
      if (!this.data.wx_openId) return;

      wx.showLoading({
        title: '加载中...'
      });

      wx.request({
        url: getApp().globalData.server_url + 'bank/recent_used',
        method: 'POST',
        data: {
          wx_openId: this.data.wx_openId,
          limit: 5
        },
        success: (res) => {
          wx.hideLoading();
          if (res.data.code === 200) {
            const processedBanks = res.data.data.map(bank => ({
              ...bank,
              wx_openId_label: bank.wx_openId ? "微信用户_" + bank.wx_openId.slice(-6) : "未知用户",
              share_mode_label: this.data.shareModes[bank.share_mode] || "未知模式",
              upload_time_label: this.formatTime(bank.upload_time)
            }));
            this.setData({
              selectedPrimary: 'recent',
              selectedSecondary: '',
              recentBanks: processedBanks,
              banks: processedBanks
            });
          }
        },
        fail: () => {
          wx.hideLoading();
        }
      });
    },

    selectRecent() {
      this.setData({
        isSearching: false,
        searchKeyword: '',
        selectedPrimary: 'recent'
      });
      this.loadRecentBanks();
    },

    selectPrimary(e) {
      const primary = e.currentTarget.dataset.name;
      const selectedCategory = this.properties.categoryTree.find(item => item.name === primary);

      if (!selectedCategory) return;

      const firstSubCategory = selectedCategory.children.length > 0 ? selectedCategory.children[0].name : '';

      this.setData({
        isSearching: false,
        searchKeyword: '',
        selectedPrimary: primary,
        selectedSecondary: firstSubCategory,
        banks: []
      });

      this.loadBanks(primary, firstSubCategory);
    },

    selectSecondary(e) {
      const secondary = e.currentTarget.dataset.name;
      this.setData({
        selectedSecondary: secondary
      });
      this.loadBanks(this.data.selectedPrimary, secondary);
    },

    loadBanks(primary, secondary) {
      wx.showLoading({
        title: '加载中...'
      });

      wx.request({
        url: getApp().globalData.server_url + 'banks',
        method: 'GET',
        data: {
          primary_outline: primary,
          secondary_outline: secondary,
          wx_openId: this.data.wx_openId,
        },
        success: (res) => {
          wx.hideLoading();
          if (res.data.code === 200) {
            const processedBanks = res.data.data.map(bank => ({
              ...bank,
              wx_openId_label: bank.wx_openId ? "微信用户_" + bank.wx_openId.slice(-6) : "未知用户",
              share_mode_label: this.data.shareModes[bank.share_mode] || "未知模式",
              upload_time_label: this.formatTime(bank.upload_time)
            }));
            this.setData({
              banks: processedBanks
            });
          } else {
            wx.showToast({
              title: '加载失败',
              icon: 'none'
            });
          }
        },
        fail: () => {
          wx.hideLoading();
          wx.showToast({
            title: '网络错误',
            icon: 'none'
          });
        }
      });
    },

    // 格式化时间
    // 假设 formatTime 方法用于将 UNIX 时间戳格式化为可读的时间格式
    formatTime(timestamp) {
      // timestamp 应该是一个 UNIX 时间戳（秒为单位）
      const date = new Date(timestamp * 1000); // 将秒转换为毫秒

      // 提取日期和时间部分（格式为：yyyy-MM-dd HH:mm:ss）
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0'); // 月份是从0开始的，需要加1
      const day = String(date.getDate()).padStart(2, '0');
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const seconds = String(date.getSeconds()).padStart(2, '0');

      // 返回格式化后的时间字符串
      return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
    },

    showDetail(e) {
      const {
        wx_openId
      } = this.data;
      const bankId = e.currentTarget.dataset.id;
      const selectedBank = this.data.banks.find(bank => bank.id === bankId);
      const that = this;

      wx.showLoading({
        title: '加载中...'
      });

      wx.request({
        url: getApp().globalData.server_url + 'bank/get_details',
        method: 'GET',
        data: {
          bank_id: bankId,
          wx_openId,
        },
        success(res) {
          wx.hideLoading();
          if (res.data.code === 200) {
            that.setData({
              showModal: true,
              showPasswordInput: false,
              selectedBank: {
                ...selectedBank,
                ...res.data.data
              }
            });
          } else {
            that.setData({
              showModal: true,
              selectedBank: selectedBank,
              showPasswordInput: true,
            });
            wx.showToast({
              title: res.data.message || '获取详情失败',
              icon: 'none'
            });
          }
        },
        fail(err) {
          wx.hideLoading();
          wx.showToast({
            title: '网络错误',
            icon: 'none'
          });
        }
      });
    },

    handlePasswordInput(e) {
      this.setData({
        password: e.detail.value
      });
    },

    async chooseBank() {
      const {
        wx_openId,
        selectedBank
      } = this.data;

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
        this.closeModal();
        wx.showToast({
          title: '题库已选择',
          icon: 'success',
          duration: 1000
        });

        setTimeout(() => {
          wx.navigateBack();
        }, 400);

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

    unlockBank() {
      const {
        password,
        wx_openId,
        selectedBank
      } = this.data;

      if (!password.trim()) {
        wx.showToast({
          title: '请输入密码',
          icon: 'none'
        });
        return;
      }

      wx.request({
        url: getApp().globalData.server_url + 'bank/unlock',
        method: 'POST',
        data: {
          bank_id: selectedBank.id,
          encrypt_key: password,
          wx_openId: wx_openId
        },
        success: (res) => {
          if (res.data.code === 200) {
            wx.showToast({
              title: '解锁成功',
              icon: 'success'
            });
            this.closeModal();
          } else {
            wx.showToast({
              title: '解锁失败',
              icon: 'error'
            });
          }
        }
      });
    },

    closeModal() {
      this.setData({
        showModal: false,
        selectedBank: null,
        password: '',
        showPasswordInput: false,
      });
    }
  }
});