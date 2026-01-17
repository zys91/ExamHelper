// app.js
App({
  globalData: {
    server_url: 'https://api.example.com/', // TODO: 替换为实际后端服务器地址
    categoryTree: [],
    openId: '',
    deviceInfo: null // 存储设备信息
  },

  onLaunch() {
    this.initializeApp();
    setTimeout(() => {
      this.initCategoryData().catch(console.error);
    }, 1000); // 延迟1秒执行，避免阻塞主线程
  },

  async initializeApp() {
    try {
      // 1. 获取设备信息
      this.globalData.deviceInfo = await this.getDeviceInfo();
      // 2. 先尝试获取缓存的openId
      const cachedOpenId = wx.getStorageSync('openId');
      if (cachedOpenId) {
        this.globalData.openId = cachedOpenId;
      } else {
        // 没有缓存则执行完整登录流程
        const code = await this.getWxLoginCode();
        const openId = await this.wxLogin(code);
        this.globalData.openId = openId;
      }
      // 3. 上报遥测数据
      await this.reportTelemetry();
      // 4. 同步用户数据
      await this.syncUserData(this.globalData.openId);
      // 5. 检查题库更新
      const selectedBankId = wx.getStorageSync('selectedBankId') || null
      if (selectedBankId) {
        await this.updateBankData(selectedBankId, this.globalData.openId);
      }
    } catch (error) {
      console.error('App initialization failed:', error);
      wx.showToast({
        title: '初始化失败，请重试',
        icon: 'none'
      });
    }
  },

  // 获取微信登录code
  getWxLoginCode() {
    return new Promise((resolve, reject) => {
      wx.login({
        success: (res) => res.code ? resolve(res.code) : reject(new Error('登录失败: ' + res.errMsg)),
        fail: reject
      });
    });
  },

  // 微信登录获取openId
  async wxLogin(code) {
    try {
      const response = await this.request({
        url: 'wxLogin',
        method: 'POST',
        data: {
          code
        },
        retry: 2
      });

      if (!response.data?.openId) {
        throw new Error(response.message || '获取openId失败');
      }

      // 登录成功保存openId
      wx.setStorageSync('openId', response.data.openId);
      return response.data.openId;
    } catch (error) {
      console.error('wxLogin failed:', error);
      // 可以在这里添加备用登录方案或错误提示
      throw error;
    }
  },

  // 同步用户数据
  async syncUserData(openId) {
    try {
      const response = await this.request({
        url: 'getUserData',
        method: 'GET',
        data: {
          openId
        }
      });
      // 只有成功获取数据时才处理同步
      this.handleDataSync(response.data);
      // 刷新首页
      this.reloadIndexPage();
    } catch (error) {
      // 特殊处理404错误（新用户）
      if (error.code === 404) {
        console.log('新用户，无同步数据');
        // 刷新首页
        this.reloadIndexPage();
        return;
      }
      console.error('syncUserData failed:', error);
      throw error;
    }
  },

  // 处理数据同步
  handleDataSync(serverData) {
    const {
      userData: backendData,
      timestamp: backendTimestamp
    } = serverData;
    const localTimestamp = wx.getStorageSync('lastSyncTimestamp') || 0;

    if (backendTimestamp > localTimestamp || !localTimestamp) {
      // 需要更新的字段列表
      const selectedBankId = backendData['selectedBankId'];
      const keysToUpdate = [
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

      // 更新本地数据
      keysToUpdate.forEach(key => {
        if (backendData.hasOwnProperty(key)) {
          wx.setStorageSync(key, backendData[key]);
        }
      });

      wx.setStorageSync('lastSyncTimestamp', backendTimestamp);
      wx.showToast({
        title: '数据同步成功',
        icon: 'success'
      });
    } else {
      wx.showToast({
        title: '数据已是最新',
        icon: 'none'
      });
    }
  },

  // 检查更新本地题库数据
  async updateBankData(bankId, openId) {
    try {
      // 获取本地存储的题库数据和版本
      const storageKey = `selectedBankData_${bankId}`;
      const localBankData = wx.getStorageSync(storageKey);
      const localVersion = localBankData?.version || 0;

      // 获取服务器最新版本信息
      const versionInfo = await this.getBankVersion(bankId, openId);

      // 比较版本
      if (versionInfo.version !== localVersion) {
        // 获取最新题库数据
        const bankConfig = await this.getBankConfig(bankId, openId);

        // 更新本地存储
        wx.setStorageSync(storageKey, bankConfig);
        wx.showToast({
          title: '题库更新成功',
          icon: 'success'
        });
        // 刷新首页
        this.reloadIndexPage();
        return true; // 表示有更新
      } else {
        // 版本相等，比较题库名称
        if (versionInfo.qb_name !== localBankData.qb_name) {
          // 仅更新题库名称（保留其他数据）
          const updatedData = {
            ...localBankData,
            qb_name: versionInfo.qb_name
          };
          wx.setStorageSync(storageKey, updatedData);
          // 刷新首页
          this.reloadIndexPage();
          return true; // 表示有更新
        }
      }
      return false; // 表示无更新
    } catch (error) {
      // 根据错误类型处理
      const status = error.code;
      switch (status) {
        case 403:
          console.warn('题库访问权限不足:', error.message || '无权访问该题库');
          // 清空相关本地数据
          wx.setStorageSync('selectedBankId', 0);
          // 显示提示信息
          wx.showModal({
            title: '访问受限',
            content: '当前题库无访问权限',
            showCancel: false,
            confirmText: '知道了'
          }).then(() => {
            // 刷新首页
            this.reloadIndexPage();
          });
          return false;

        case 404:
          console.warn('题库不存在:', error.message || '题库不存在或已下架');
          // 清空相关本地数据
          wx.setStorageSync('selectedBankId', 0);
          // 显示提示信息
          wx.showModal({
            title: '题库不存在',
            content: '当前题库已被删除或下架',
            showCancel: false,
            confirmText: '返回首页'
          }).then(() => {
            // 刷新首页
            this.reloadIndexPage();
          });
          return false;
      }
      throw error;
    }
  },

  // 刷新首页
  reloadIndexPage() {
    const pages = getCurrentPages();
    if (pages.length > 0) {
      // 检查当前页面是否是首页，如果是则直接刷新
      if (pages[0].route === 'pages/index/index') {
        pages[0].onShow();
      } else {
        // 否则跳转到首页
        wx.reLaunch({
          url: '/pages/index/index'
        });
      }
    }
  },

  // 获取题库版本信息
  async getBankVersion(bankId, openId) {
    try {
      const response = await this.request({
        url: 'bank/get_version',
        method: 'GET',
        data: {
          bank_id: bankId,
          wx_openId: openId
        }
      });
      return response.data; // 应包含version字段
    } catch (error) {
      console.error('getBankVersion failed:', error);
      throw error;
    }
  },

  // 获取目标题库数据
  async getBankConfig(bankId, openId) {
    try {
      const response = await this.request({
        url: 'bank/get_config',
        method: 'GET',
        data: {
          bank_id: bankId,
          wx_openId: openId
        }
      });
      return response.data;
    } catch (error) {
      console.error('getBankConfig failed:', error);
      throw error;
    }
  },

  // 初始化分类数据
  async initCategoryData() {
    try {
      // 先尝试从缓存读取
      const cachedData = wx.getStorageSync('categoryTree');
      if (cachedData?.length > 0) {
        this.globalData.categoryTree = cachedData;
      }

      // 再从服务器获取最新数据
      const response = await this.request({
        url: 'getBankCat',
        method: 'GET',
        retry: 2
      });

      this.globalData.categoryTree = response.data;
      wx.setStorageSync('categoryTree', response.data);
    } catch (error) {
      console.error('initCategoryData failed:', error);
      if (!this.globalData.categoryTree?.length) {
        wx.showToast({
          title: '题库目录加载失败',
          icon: 'none'
        });
      }
      throw error;
    }
  },

  // 获取设备信息（使用新API）
  async getDeviceInfo() {
    try {
      // 使用新的API组合获取信息
      const [deviceInfo, windowInfo, appBaseInfo] = await Promise.all([
        this.getWxDeviceInfo(),
        this.getWxWindowInfo(),
        this.getWxAppBaseInfo()
      ]);

      return {
        model: deviceInfo.model,
        brand: deviceInfo.brand,
        system: deviceInfo.system,
        platform: deviceInfo.platform,
        SDKVersion: appBaseInfo.SDKVersion,
        screenWidth: windowInfo.screenWidth,
        screenHeight: windowInfo.screenHeight,
        language: appBaseInfo.language,
        wxVersion: appBaseInfo.version,
        appVersion: appBaseInfo.miniPgVersion,
        deviceId: deviceInfo.deviceId
      };
    } catch (error) {
      console.error('获取设备信息失败:', error);
      return {
        model: 'unknown',
        brand: 'unknown',
        system: 'unknown',
        platform: 'unknown',
        SDKVersion: 'unknown',
        screenWidth: 0,
        screenHeight: 0,
        language: 'unknown',
        wxVersion: 'unknown',
        appVersion: 'unknown',
        deviceId: 'unknown'
      };
    }
  },

  // 获取设备信息
  getWxDeviceInfo() {
    return new Promise((resolve) => {
      try {
        let deviceInfo;
        if (wx.getDeviceInfo) {
          deviceInfo = wx.getDeviceInfo();
        } else {
          // 兼容旧版本
          deviceInfo = wx.getSystemInfoSync();
        }
        resolve({
          model: deviceInfo.model || 'unknown',
          brand: deviceInfo.brand || 'unknown',
          system: deviceInfo.system || 'unknown',
          platform: deviceInfo.platform || 'unknown',
          deviceId: this.generateDeviceFingerprint(deviceInfo)
        });
      } catch (error) {
        console.error('获取设备信息失败:', error);
        resolve({
          model: 'unknown',
          brand: 'unknown',
          system: 'unknown',
          platform: 'unknown',
          deviceId: 'unknown'
        });
      }
    });
  },

  // 获取窗口信息
  getWxWindowInfo() {
    return new Promise((resolve) => {
      try {
        let windowInfo;
        if (wx.getWindowInfo) {
          windowInfo = wx.getWindowInfo();
        } else {
          // 兼容旧版本
          windowInfo = wx.getSystemInfoSync();
        }
        resolve({
          screenWidth: windowInfo.screenWidth || 0,
          screenHeight: windowInfo.screenHeight || 0
        });
      } catch (error) {
        console.error('获取窗口信息失败:', error);
        resolve({
          screenWidth: 0,
          screenHeight: 0
        });
      }
    });
  },

  // 获取应用基础信息
  getWxAppBaseInfo() {
    return new Promise((resolve) => {
      try {
        let appInfo = {};
        const accountInfo = wx.getAccountInfoSync();
        if (wx.getAppBaseInfo) {
          appInfo = wx.getAppBaseInfo();
        } else {
          // 兼容旧版本
          appInfo = wx.getSystemInfoSync();
        }
        resolve({
          SDKVersion: appInfo.SDKVersion || 'unknown',
          language: appInfo.language || 'unknown',
          version: appInfo.version || 'unknown',
          miniPgVersion: accountInfo.miniProgram.version || 'unknown',
        });
      } catch (error) {
        console.error('获取应用信息失败:', error);
        resolve({
          SDKVersion: 'unknown',
          language: 'unknown',
          version: 'unknown',
          miniPgVersion: 'unknown'
        });
      }
    });
  },

  // 生成设备指纹
  generateDeviceFingerprint(deviceInfo) {
    const str = `${deviceInfo.model}-${deviceInfo.system}-${deviceInfo.platform}`;
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return hash.toString(16);
  },

  // 上报遥测数据
  async reportTelemetry() {
    try {
      // 获取网络类型
      const networkType = await this.getNetworkType();

      // 准备遥测数据
      const telemetryData = {
        wx_openId: this.globalData.openId,
        device_model: this.globalData.deviceInfo.model,
        device_brand: this.globalData.deviceInfo.brand,
        os_version: this.globalData.deviceInfo.system,
        sdk_version: this.globalData.deviceInfo.SDKVersion,
        screen_width: this.globalData.deviceInfo.screenWidth,
        screen_height: this.globalData.deviceInfo.screenHeight,
        language: this.globalData.deviceInfo.language,
        wx_version: this.globalData.deviceInfo.wxVersion,
        app_version: this.globalData.deviceInfo.appVersion,
        network_type: networkType,
        device_id: this.globalData.deviceInfo.deviceId
      };

      // 上报数据
      await this.request({
        url: 'telemetry/report',
        method: 'POST',
        data: telemetryData
      });

      console.log('遥测数据上报成功，当前版本：', telemetryData.app_version);
    } catch (error) {
      console.error('遥测数据上报失败:', error);
      // 静默失败，不影响主流程
    }
  },

  // 获取网络类型
  getNetworkType() {
    return new Promise((resolve) => {
      wx.getNetworkType({
        success: (res) => resolve(res.networkType),
        fail: () => resolve('unknown')
      });
    });
  },

  // 封装请求方法
  request({
    url,
    method,
    data,
    timeout = 5000,
    retry = 1
  }) {
    return new Promise((resolve, reject) => {
      const requestTask = wx.request({
        url: this.globalData.server_url + url,
        method,
        data,
        timeout,
        success: (res) => {
          // 后端将错误码放在数据段的code中，HTTP状态码始终为200
          if (res.statusCode === 200) {
            const responseData = res.data;
            if (responseData?.code === 200) {
              // 成功响应
              resolve(responseData);
            } else {
              // 业务逻辑错误
              const error = new Error(responseData?.message);
              error.code = responseData?.code;
              reject(error);
            }
          } else {
            // HTTP网络错误
            const error = new Error(this.mapHttpError(res.statusCode));
            error.code = res.statusCode;
            reject(error);
          }
        },
        fail: (err) => {
          if (retry > 0) {
            setTimeout(() => {
              this.request({
                  url,
                  method,
                  data,
                  timeout,
                  retry: retry - 1
                })
                .then(resolve)
                .catch(reject);
            }, 1000);
          } else {
            reject(err);
          }
        }
      });

      // 取消请求的超时处理
      if (timeout) {
        setTimeout(() => {
          requestTask.abort();
          reject(new Error('请求超时'));
        }, timeout);
      }
    });
  },

  // HTTP状态码错误映射
  mapHttpError(code) {
    const map = {
      400: '请求参数错误',
      401: '未授权，请重新登录',
      403: '拒绝访问',
      404: '请求资源不存在',
      405: '请求方法不允许',
      408: '请求超时',
      500: '服务器内部错误',
      502: '网关错误',
      503: '服务不可用',
      504: '网关超时'
    };
    return map[code] || `服务器错误: ${code}`;
  },
});