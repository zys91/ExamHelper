Page({
  data: {
    results: [],
    bankId: null,
    score: 0,
    passScore: 0
  },
  onLoad(options) {
    const selectedBankData = wx.getStorageSync(`selectedBankData_${options.bankId}`);
    this.setData({
      bankId: options.bankId,
      results: wx.getStorageSync('tmp_quizResults') || [],
      score: Number(options.quizScore), // 确保将 score 转换为数字
      passScore: selectedBankData.exam_passing_score || 0,
    });
  },
  goToQuestionPage(e) {
    const id = e.currentTarget.dataset.id; // 获取点击项的 ID
    wx.navigateTo({
      url: `/pages/question/question?mode=review&bankId=${this.data.bankId}&id=${id}` // 跳转到 question 页面，带上 ID 参数
    });
  }
});