// index.js
Page({
  data: {
    bankName: '',
    hasBankSet: false,
    bankId: null,
    shareId: null
  },

  onLoad(options) {
    // 处理分享链接参数（优先处理）
    if (options.shareId) {
      this.setData({
        shareId: options.shareId
      });
      this.handleShareNotification(options.shareId);
    }
  },

  onShow() {
    // 初始化题库数据
    this.initBankData();
  },

  // 初始化题库数据
  initBankData() {
    try {
      const selectedBankId = wx.getStorageSync('selectedBankId') || 0;
      const selectedBankData = wx.getStorageSync(`selectedBankData_${selectedBankId}`) || {};

      this.setData({
        bankId: selectedBankId,
        bankName: selectedBankData.qb_name || '点击设置题库',
        hasBankSet: !!selectedBankId
      });

      if (selectedBankId && !selectedBankData) {
        this.clearInvalidBankData(selectedBankId);
      }
    } catch (error) {
      console.error('初始化题库数据失败:', error);
      this.setData({
        bankName: '题库加载失败',
        bankId: 0,
        hasBankSet: false
      });
    }
  },

  // 处理分享通知
  handleShareNotification(shareId) {
    wx.showModal({
      title: '好友分享',
      content: '你的好友给你分享了一个题库',
      showCancel: true,
      confirmText: '立即查看',
      cancelText: '稍后再说'
    }).then(res => {
      if (res.confirm) {
        this.navigateToSettings(null, shareId);
      }
    });
  },

  // 增强的跳转设置页方法（支持带参跳转）
  navigateToSettings(e, shareId = null) {
    let url = '/pages/settings/settings';

    // 如果有分享ID，添加到参数
    if (shareId && typeof shareId !== 'object') {
      url += `?searchId=${shareId}`;
    }

    wx.navigateTo({
      url: url,
      fail: (err) => {
        console.error('跳转设置页失败:', err);
        wx.showToast({
          title: '无法打开设置页',
          icon: 'none'
        });
      }
    });
  },

  // 优化后的分享功能
  onShareAppMessage() {
    const sharePath = this.data.hasBankSet ?
      `/pages/index/index?shareId=${this.data.bankId}` :
      '/pages/index/index';

    return {
      title: this.data.hasBankSet ?
        `一起来备考${this.data.bankName}吧！` : '考核宝：高效备考，轻松通关',
      path: sharePath,
      imageUrl: getApp().globalData.server_url + 'download/share.png',
      success: (res) => {
        wx.showToast({
          title: '分享成功',
          icon: 'success'
        });
      },
      fail: (err) => {
        console.error('分享失败:', err);
        wx.showToast({
          title: '分享失败',
          icon: 'none'
        });
      }
    };
  },


  // 统一的题库检查方法
  checkBankSet() {
    if (!this.data.hasBankSet) {
      wx.showToast({
        title: '请先选择题库',
        icon: 'none',
        duration: 1000,
        mask: true,
        complete: () => {
          setTimeout(() => {
            this.navigateToSettings(null);
          }, 1000);
        }
      });
      return false;
    }
    return true;
  },

  // 清理无效题库数据
  clearInvalidBankData(bankId) {
    try {
      wx.removeStorageSync('selectedBankId');
      wx.removeStorageSync(`selectedBankData_${bankId}`);
      this.setData({
        bankId: 0,
        bankName: '题库已失效',
        hasBankSet: false
      });
    } catch (error) {
      console.error('清理题库数据失败:', error);
    }
  },

  // 增强的错题检查
  checkWrongQuestions() {
    if (!this.checkBankSet()) return false;

    try {
      const wrongQuestions = wx.getStorageSync(`wrongQuestions_${this.data.bankId}`) || {};
      if (Object.keys(wrongQuestions).length === 0) {
        wx.showToast({
          title: '当前无错题记录',
          icon: 'none',
          duration: 1000
        });
        return false;
      }
      return true;
    } catch (error) {
      console.error('检查错题失败:', error);
      wx.showToast({
        title: '获取错题失败',
        icon: 'none'
      });
      return false;
    }
  },

  // 增强的收藏检查
  checkFavorites() {
    if (!this.checkBankSet()) return false;

    try {
      const favorites = wx.getStorageSync(`favoriteQuestions_${this.data.bankId}`) || {};
      if (Object.keys(favorites).length === 0) {
        wx.showToast({
          title: '当前无收藏题目',
          icon: 'none',
          duration: 1000
        });
        return false;
      }
      return true;
    } catch (error) {
      console.error('检查收藏失败:', error);
      wx.showToast({
        title: '获取收藏失败',
        icon: 'none'
      });
      return false;
    }
  },

  randomQuiz() {
    if (this.checkBankSet()) {
      this.navigateToQuestion('random');
    }
  },

  sequentialQuiz() {
    if (this.checkBankSet()) {
      this.navigateToQuestion('sequential');
    }
  },

  wrongQuestionQuiz() {
    if (this.checkWrongQuestions()) {
      this.navigateToQuestion('wrong');
    }
  },

  favoriteQuiz() {
    if (this.checkFavorites()) {
      this.navigateToQuestion('favorite');
    }
  },

  highFrequencyQuiz() {
    if (this.checkBankSet()) {
      this.navigateToQuestion('highfreq');
    }
  },

  // 统一的题目页面跳转
  navigateToQuestion(mode) {
    setTimeout(() => {
      wx.navigateTo({
        url: `/pages/question/question?mode=${mode}&bankId=${this.data.bankId}`,
        fail: (err) => {
          console.error(`跳转${mode}模式失败:`, err);
          wx.showToast({
            title: '打开题目页失败',
            icon: 'none'
          });
        }
      });
    }, 150);
  },

  // 模拟考试
  simulateQuiz() {
    if (this.checkBankSet()) {
      setTimeout(() => {
        wx.navigateTo({
          url: '/pages/exam/exam?bankId=' + this.data.bankId,
          fail: (err) => {
            console.error('跳转模拟考试失败:', err);
            wx.showToast({
              title: '打开考试页失败',
              icon: 'none'
            });
          }
        });
      }, 150);
    }
  },

  searchPage() {
    if (this.checkBankSet()) {
      setTimeout(() => {
        wx.navigateTo({
          url: `/pages/browse/browse?mode=search&bankId=${this.data.bankId}`,
          fail: (err) => {
            console.error('跳转快速搜题页面失败:', err);
            wx.showToast({
              title: '打开搜题页失败',
              icon: 'none'
            });
          }
        });
      }, 150);
    }
  },

  browseBank() {
    if (this.checkBankSet()) {
      setTimeout(() => {
        wx.navigateTo({
          url: `/pages/browse/browse?mode=browse&bankId=${this.data.bankId}`,
          fail: (err) => {
            console.error('跳转题库浏览页面失败:', err);
            wx.showToast({
              title: '打开浏览页失败',
              icon: 'none'
            });
          }
        });
      }, 150);
    }
  },

  // 数据同步
  updateRecord() {
    wx.showModal({
      title: '同步数据',
      content: `是否立即同步当前的刷题进度？\n🔔提示：可实现跨端数据同步，接力刷题`,
      success: async (res) => {
        if (res.confirm) {
          wx.showLoading({
            title: '数据同步中...',
            mask: true
          });

          try {
            const userData = {};
            const selectedBankId = this.data.bankId;
            const openId = getApp().globalData.openId;

            // 1. 验证基础条件
            if (!openId) {
              throw new Error('未登录');
            }
            if (!selectedBankId) {
              throw new Error('未选择题库');
            }

            // 2. 收集动态bankId相关数据
            const dynamicKeys = [
              'selectedBankId',
              `selectedBankData_${selectedBankId}`,
              `stats_${selectedBankId}`,
              `sequentialIndex_${selectedBankId}`,
              `randomIndex_${selectedBankId}`,
              `wrongQuestions_${selectedBankId}`,
              `favoriteQuestions_${selectedBankId}`,
              `questionOrder_${selectedBankId}_random`,
              `typeStartMap_${selectedBankId}_random`,
              `questionHistory_${selectedBankId}_random`,
              `questionHistory_${selectedBankId}_sequential`,
            ];

            dynamicKeys.forEach(key => {
              const value = wx.getStorageSync(key);
              if (value !== undefined && value !== null) {
                userData[key] = value;
              }
            });

            // 3. 检查数据有效性
            if (Object.keys(userData).length === 0) {
              throw new Error('无有效数据');
            }

            // 4. 准备元数据
            const timestamp = Date.now();

            // 5. 构建上传数据
            const uploadData = {
              openId: openId,
              userData: userData,
              timestamp: timestamp,
              metadata: getApp().globalData.deviceInfo,
            };

            // 6. 更新本地时间戳
            wx.setStorageSync('lastSyncTimestamp', timestamp);

            // 7. 发送到服务器
            wx.request({
              url: getApp().globalData.server_url + 'saveUserData',
              method: 'POST',
              data: uploadData,
              header: {
                'Content-Type': 'application/json',
              },
              success: (res) => {
                if (res.data.code === 200) {
                  wx.hideLoading();
                  wx.showToast({
                    title: '同步成功',
                    icon: 'success',
                    duration: 1000
                  });
                } else {
                  throw new Error(res.data.message || '同步失败');
                }
              },
              fail: (err) => {
                wx.hideLoading();
                wx.showToast({
                  title: '网络错误',
                  icon: 'none',
                  duration: 2000
                });
                console.error('同步失败:', err);
              }
            });

          } catch (error) {
            console.error('同步失败:', error);
            wx.hideLoading();
            wx.showToast({
              title: error.message || '同步异常',
              icon: 'none',
              duration: 2000
            });
          }
        }
      }
    });
  },

});