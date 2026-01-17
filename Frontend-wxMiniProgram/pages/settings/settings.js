Page({
  data: {
    currentTab: 0,
    searchId: null,
  },

  onLoad(options) {
    // 从 URL 获取 searchId
    if (options.searchId) {
      this.setData({
        searchId: options.searchId
      });
    }
  },

  // 点击切换 Tab
  switchTab(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.currentTab !== index) {
      this.setData({
        currentTab: index
      });
    }
  },

  // Swiper 滑动切换 Tab
  swiperChange(e) {
    this.setData({
      currentTab: e.detail.current
    });
  }
});