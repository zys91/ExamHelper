Page({
  data: {
    quizDetails: null,
    bankId: null,
    isLoading: false,
  },

  onLoad(options) {
    const selectedBankData = wx.getStorageSync(`selectedBankData_${options.bankId}`);
    this.setData({
      bankId: options.bankId,
      quizDetails: selectedBankData,
    });
  },

  onInputChange(e) {
    const {
      field
    } = e.currentTarget.dataset;
    const value = e.detail.value;
    this.setData({
      [`quizDetails.${field}`]: value
    });
  },

  validateNumberFields() {
    const fields = [
      'exam_total_score',
      'exam_passing_score',
      'exam_question_sum'
    ];

    const invalidFields = fields.filter(field => {
      const value = parseFloat(this.data.quizDetails[field]);
      return isNaN(value) || value <= 0;
    });

    if (invalidFields.length > 0) {
      wx.showToast({
        title: `请完善基本设置`,
        icon: 'none',
        duration: 1000
      });
      return false;
    }

    // 检测题目数量是否超出题库限制
    const {
      exam_scq_num: scqNum,
      exam_mcq_num: mcqNum,
      exam_tof_num: tofNum,
      qb_scq_sum: scqSum,
      qb_mcq_sum: mcqSum,
      qb_tof_sum: tofSum
    } = this.data.quizDetails;

    const numScqNum = parseInt(scqNum) || 0;
    const numMcqNum = parseInt(mcqNum) || 0;
    const numTofNum = parseInt(tofNum) || 0;
    const numScqSum = parseInt(scqSum) || 0;
    const numMcqSum = parseInt(mcqSum) || 0;
    const numTofSum = parseInt(tofSum) || 0;

    if (numScqNum > numScqSum) {
      wx.showToast({
        title: `单选题数量不能超过题库中的总数(${numScqSum})`,
        icon: 'none',
        duration: 3000
      });
      return false;
    }

    if (numMcqNum > numMcqSum) {
      wx.showToast({
        title: `多选题数量不能超过题库中的总数(${numMcqSum})`,
        icon: 'none',
        duration: 3000
      });
      return false;
    }

    if (numTofNum > numTofSum) {
      wx.showToast({
        title: `判断题数量不能超过题库中的总数(${numTofSum})`,
        icon: 'none',
        duration: 3000
      });
      return false;
    }

    return true;
  },

  saveSettings() {
    this.setData({
      isLoading: true
    }); // 禁用按钮
    // 验证数字字段
    if (!this.validateNumberFields()) {
      this.setData({
        isLoading: false
      });
      return;
    }

    const numTotalScore = parseFloat(this.data.quizDetails.exam_total_score);
    const numPassScore = parseFloat(this.data.quizDetails.exam_passing_score);
    const numSingleChoiceNum = parseInt(this.data.quizDetails.exam_scq_num);
    const numSingleChoiceScore = parseFloat(this.data.quizDetails.exam_scq_score);
    const numMultiChoiceNum = parseInt(this.data.quizDetails.exam_mcq_num);
    const numMultiChoiceScore = parseFloat(this.data.quizDetails.exam_mcq_score);
    const numJudgmentNum = parseInt(this.data.quizDetails.exam_tof_num);
    const numJudgmentScore = parseFloat(this.data.quizDetails.exam_tof_score);
    const numTotalQuestions = parseInt(this.data.quizDetails.exam_question_sum);

    const updatedQuizDetails = {
      ...this.data.quizDetails,
      exam_total_score: numTotalScore,
      exam_passing_score: numPassScore,
      exam_scq_num: numSingleChoiceNum,
      exam_scq_score: numSingleChoiceScore,
      exam_mcq_num: numMultiChoiceNum,
      exam_mcq_score: numMultiChoiceScore,
      exam_tof_num: numJudgmentNum,
      exam_tof_score: numJudgmentScore,
      exam_question_sum: numTotalQuestions
    };

    this.setData({
      quizDetails: updatedQuizDetails
    });

    // 验证及格分
    if (numPassScore > numTotalScore) {
      wx.showToast({
        title: '及格分不能超过总分',
        icon: 'none',
        duration: 2000
      });
      this.setData({
        isLoading: false
      });
      return;
    }

    // 验证总分
    const calculatedTotal = numSingleChoiceNum * numSingleChoiceScore +
      numMultiChoiceNum * numMultiChoiceScore +
      numJudgmentNum * numJudgmentScore;

    if (Math.abs(numTotalScore - calculatedTotal) > 0.01) {
      wx.showToast({
        title: `总分计算不匹配，应为 ${calculatedTotal}`,
        icon: 'none',
        duration: 3000
      });
      this.setData({
        isLoading: false
      });
      return;
    }

    // 验证总题数
    if (numTotalQuestions !== (numSingleChoiceNum + numMultiChoiceNum + numJudgmentNum)) {
      wx.showToast({
        title: `总题数应为 ${numSingleChoiceNum + numMultiChoiceNum + numJudgmentNum}`,
        icon: 'none',
        duration: 3000
      });
      this.setData({
        isLoading: false
      });
      return;
    }

    // 保存到本地存储
    wx.setStorageSync(`selectedBankData_${this.data.bankId}`, this.data.quizDetails);
    wx.showToast({
      title: '进入考试中...',
      icon: 'success',
      duration: 600,
      success: () => {
        setTimeout(() => {
          wx.navigateTo({
            url: `/pages/question/question?mode=simulate&bankId=${this.data.bankId}`
          });
          this.setData({
            isLoading: false
          });
        }, 800);
      }
    });
  },
});