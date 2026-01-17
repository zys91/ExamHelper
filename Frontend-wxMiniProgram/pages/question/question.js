Page({
  data: {
    wx_openId: '',
    mode: '',
    bankId: null,
    question: null,
    selectedAnswers: [],
    submitAnswers: '',
    result: null,
    inputIndex: '',
    currentIndex: 0,
    questionIds: [],

    quizScore: 0,
    quizScqScore: 0,
    quizMcqScore: 0,
    quizTofScore: 0,
    quizResults: [],
    showResultsFlag: false,

    favoriteQuestions: {}, // hash table for favorite questions
    wrongQuestions: {}, // map for wrong questions (qId -> count)

    stats: {
      answeredCount: 0,
      wrongCount: 0,
      correctRate: 0
    },
    progress: 0,
    isLoading: false,
    isProcessing: false,

    touchStartX: 0, // 触摸起始X坐标
    touchEndX: 0, // 触摸结束X坐标
    touchStartY: 0, // 触摸起始Y坐标
    touchEndY: 0, // 触摸结束Y坐标

    showQuestionListModal: false,
    questionHistory: {}, // 记录每道题的答题状态
    qListAnimationData: {},
    isListLoading: false,
    questionListIds: [], // 初始数据
    scrollToIndex: 0, // 需要滚动到的索引
    loadRange: 100, // 预加载范围
    typeStartMap: {},
    typeNavigation: {},

    showSettingsModal: false,
    settingsAnimationData: {},
    autoSubmit: false, // 自动提交
    autoNext: false, // 自动切题
    roteLearningMode: false, // 背题模式
    optionShuffle: false, // 选项打乱
    shuffleSeed: -1, // 随机种子，-1表示无打乱

    questionCache: {}, // 题目缓存 {qId: questionData}
    cacheQueue: [], // 缓存键的顺序队列，用于维护FIFO顺序
    cacheSize: 8, // 缓存区大小，可调整
    isPreloading: false, // 是否正在预加载

    // 添加字体大小相关数据
    fontSize: 16, // 默认字号
    minFontSize: 10, // 最小字号
    maxFontSize: 30, // 最大字号
  },
  onLoad(options) {
    // 从缓存中获取设置
    const selectedBankData = wx.getStorageSync(`selectedBankData_${options.bankId}`);
    const quizSettings = wx.getStorageSync('quizSettings') || {};

    if (!selectedBankData) {
      wx.showToast({
        title: '题库数据加载失败',
        icon: 'error'
      });
      setTimeout(() => wx.navigateBack(), 1500);
      return;
    }

    // 初始化数据
    this.setData({
      wx_openId: getApp().globalData.openId,
      mode: options.mode,
      bankId: options.bankId,
      quizScore: selectedBankData.exam_total_score,
      quizScqScore: selectedBankData.exam_scq_score,
      quizMcqScore: selectedBankData.exam_mcq_score,
      quizTofScore: selectedBankData.exam_tof_score,
      favoriteQuestions: this.getStorageData(`favoriteQuestions_${options.bankId}`, {}),
      wrongQuestions: this.getStorageData(`wrongQuestions_${options.bankId}`, {}),
      autoSubmit: quizSettings.autoSubmit ?? true,
      autoNext: quizSettings.autoNext ?? true,
      roteLearningMode: quizSettings.roteLearningMode ?? false,
      optionShuffle: quizSettings.optionShuffle ?? false,
      shuffleSeed: quizSettings.shuffleSeed !== undefined ? quizSettings.shuffleSeed : -1,
      fontSize: quizSettings.fontSize ?? 16,
    });

    // 重设字体大小
    this.setDynamicFontSize();
    // 加载统计数据
    this.loadStats();

    // 根据不同模式初始化题目
    if (options.mode === 'simulate') {
      this.initSimulateMode(selectedBankData);
    } else if (options.mode === 'sequential') {
      this.initSequentialMode(selectedBankData);
      // 加载题目历史记录
      this.loadQuestionHistory();
    } else if (options.mode === 'review') {
      this.setData({
        questionIds: [options.id],
        currentIndex: 0,
        autoNext: false,
        autoSubmit: false,
        roteLearningMode: false,
        optionShuffle: false,
        shuffleSeed: -1
      });
    } else if (options.mode === 'wrong') {
      this.initWrongMode();
    } else if (options.mode === 'favorite') {
      this.initFavoriteMode();
    } else if (options.mode === 'random') {
      this.initRandomMode(selectedBankData);
      // 加载题目历史记录
      this.loadQuestionHistory();
    } else if (options.mode === 'highfreq') {
      this.initHighFreqMode();
      return;
    }

    // 加载当前题目
    this.loadQuestion(this.data.questionIds[this.data.currentIndex], 'forward');
    this.updateProgress(Object.keys(this.data.questionHistory).length, this.data.questionIds.length);
    this.loadInitialQuestions(this.data.currentIndex);
    this.initTypeNavigation();
  },

  // 初始化模拟考试模式
  initSimulateMode(bankData) {
    const selectedScqIds = this.getRandomIds(bankData.scq_ids, bankData.exam_scq_num);
    const selectedMcqIds = this.getRandomIds(bankData.mcq_ids, bankData.exam_mcq_num);
    const selectedTofIds = this.getRandomIds(bankData.tof_ids, bankData.exam_tof_num);
    const targetQids = [...selectedScqIds, ...selectedMcqIds, ...selectedTofIds];

    // 创建题型映射表
    const typeStartMap = {};
    if (selectedScqIds.length > 0) {
      typeStartMap[0] = '单选题';
    }
    if (selectedMcqIds.length > 0) {
      typeStartMap[selectedScqIds.length] = '多选题';
    }
    if (selectedTofIds.length > 0) {
      typeStartMap[selectedScqIds.length + selectedMcqIds.length] = '判断题';
    }

    this.setData({
      questionIds: targetQids,
      currentIndex: 0,
      autoSubmit: false,
      autoNext: true,
      roteLearningMode: false,
      typeStartMap
    });
  },

  // 初始化顺序刷题模式
  initSequentialMode(bankData) {
    const targetQids = [...bankData.scq_ids, ...bankData.mcq_ids, ...bankData.tof_ids];
    const storageKey = `sequentialIndex_${this.data.bankId}`;
    let lastIndex = this.getStorageData(storageKey, 0);

    if (lastIndex >= targetQids.length) {
      lastIndex = 0;
    }

    // 创建题型映射表
    const typeStartMap = {};
    if (bankData.scq_ids.length > 0) {
      typeStartMap[0] = '单选题';
    }
    if (bankData.mcq_ids.length > 0) {
      typeStartMap[bankData.scq_ids.length] = '多选题';
    }
    if (bankData.tof_ids.length > 0) {
      typeStartMap[bankData.scq_ids.length + bankData.mcq_ids.length] = '判断题';
    }

    this.setData({
      questionIds: targetQids,
      currentIndex: lastIndex,
      typeStartMap
    });
  },

  // 初始化错题模式
  initWrongMode() {
    const wrongQuestions = this.data.wrongQuestions;
    const sortedWrongIds = Object.keys(wrongQuestions)
      .map(qId => ({
        qId,
        count: wrongQuestions[qId]
      }))
      .sort((a, b) => b.count - a.count)
      .map(item => item.qId);

    this.setData({
      questionIds: sortedWrongIds,
      currentIndex: 0
    });
  },

  // 初始化收藏模式
  initFavoriteMode() {
    const favoriteQuestions = this.data.favoriteQuestions;
    const sortedFavoriteIds = Object.keys(favoriteQuestions)
      .map(qId => ({
        qId,
        timestamp: favoriteQuestions[qId]
      }))
      .sort((a, b) => a.timestamp - b.timestamp)
      .map(item => item.qId);

    this.setData({
      questionIds: sortedFavoriteIds,
      currentIndex: 0
    });
  },

  // 初始化随机模式（按题型分别随机）
  initRandomMode(bankData) {
    const storageKey1 = `questionOrder_${this.data.bankId}_random`;
    const storageKey2 = `typeStartMap_${this.data.bankId}_random`;

    // 尝试从缓存读取已保存的顺序
    const savedOrder = this.getStorageData(storageKey1, null);
    const allIds = new Set([...bankData.scq_ids, ...bankData.mcq_ids, ...bankData.tof_ids]);
    const savedOrderSet = new Set(savedOrder);

    if (savedOrder &&
      Array.isArray(savedOrder) &&
      savedOrder.length === allIds.size && [...savedOrderSet].every(id => allIds.has(id))) {
      // 使用已保存的顺序
      this.setData({
        questionIds: savedOrder,
        currentIndex: this.getStorageData(`randomIndex_${this.data.bankId}`, 0),
        typeStartMap: this.getStorageData(storageKey2, {})
      });
    } else {
      // 使用新生成的随机顺序
      const {
        questionIds,
        typeStartMap
      } = this.shuffleQuestionsByType(bankData.scq_ids, bankData.mcq_ids, bankData.tof_ids);

      this.setData({
        questionIds,
        currentIndex: 0,
        typeStartMap
      });
      this.saveQuestionOrder();
    }
  },

  // 初始化高频错题模式
  initHighFreqMode() {
    wx.showLoading({
      title: '加载高频错题中...',
      mask: true
    });

    wx.request({
      url: getApp().globalData.server_url + `bank/top_difficult?bank_id=${this.data.bankId}`,
      success: (res) => {
        wx.hideLoading();
        if (res.data.code === 200) {
          const questionIds = res.data.data.questions || [];
          if (questionIds.length === 0) {
            wx.showToast({
              title: '暂无高频错题',
              icon: 'none',
              duration: 1000
            });
            setTimeout(() => {
              wx.navigateBack();
            }, 1000);
          } else {
            this.setData({
              questionIds,
              currentIndex: 0
            });
            this.loadQuestion(this.data.questionIds[0], 'forward');
            this.updateProgress(0, this.data.questionIds.length);
          }
        } else {
          wx.showToast({
            title: res.data.message || '获取失败',
            icon: 'error',
            duration: 1000
          });
          setTimeout(() => {
            wx.navigateBack();
          }, 1000);
        }
      },
      fail: (err) => {
        wx.hideLoading();
        wx.showToast({
          title: '网络错误',
          icon: 'error',
          duration: 1000
        });
        setTimeout(() => {
          wx.navigateBack();
        }, 1000);
      }
    });
  },

  // 获取本地存储数据
  getStorageData(key, defaultValue) {
    return wx.getStorageSync(key) || defaultValue;
  },

  // 保存模式索引
  saveModeIndex(mode, index) {
    if (index < this.data.questionIds.length) {
      let storageKey;
      switch (mode) {
        case 'sequential':
          storageKey = `sequentialIndex_${this.data.bankId}`;
          break;
        case 'random':
          storageKey = `randomIndex_${this.data.bankId}`;
          break;
        default:
          return;
      }
      wx.setStorageSync(storageKey, index);
    }
  },

  getRandomIds(idsArray, num) {
    // 如果题目数量不足要求的数量，直接返回所有题目
    if (idsArray.length <= num) {
      return idsArray;
    }
    // 打乱数组，随机取前 num 个
    const shuffledArray = idsArray.sort(() => 0.5 - Math.random());
    return shuffledArray.slice(0, num);
  },

  shuffleArray(array) {
    const newArray = [...array];
    for (let i = newArray.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [newArray[i], newArray[j]] = [newArray[j], newArray[i]];
    }
    return newArray;
  },

  // 按题型分别随机打乱题目顺序
  shuffleQuestionsByType(scqIds, mcqIds, tofIds) {
    // 分别随机打乱三种题型
    const shuffledScq = this.shuffleArray([...scqIds]);
    const shuffledMcq = this.shuffleArray([...mcqIds]);
    const shuffledTof = this.shuffleArray([...tofIds]);

    // 拼接三种题型的随机顺序
    const shuffledIds = [...shuffledScq, ...shuffledMcq, ...shuffledTof];

    // 创建题型映射表
    const typeStartMap = {};
    if (shuffledScq.length > 0) {
      typeStartMap[0] = '单选题';
    }
    if (shuffledMcq.length > 0) {
      typeStartMap[shuffledScq.length] = '多选题';
    }
    if (shuffledTof.length > 0) {
      typeStartMap[shuffledScq.length + shuffledMcq.length] = '判断题';
    }

    return {
      questionIds: shuffledIds,
      typeStartMap
    };
  },

  getQuestionTypeClass(type) {
    switch (type) {
      case '单选题':
        return 'single-choice';
      case '多选题':
        return 'multiple-choice';
      case '判断题':
        return 'true-false';
      default:
        return 'default-type';
    }
  },

  loadQuestion(qId, dir) {
    if (this.data.isLoading) return;
    this.setData({
      isLoading: true
    });

    if (qId === undefined || qId === null) {
      console.error("qId is undefined or null");
      wx.showToast({
        title: '加载失败',
        icon: 'none'
      });
      return;
    }

    // 1. 首先尝试从缓存中读取
    if (this.data.questionCache[qId]) {
      this.processQuestion({
        ...this.data.questionCache[qId]
      });
      this.setData({
        isLoading: false
      });

      // 加载后立即开始预加载下一批题目
      this.preloadNextQuestions(dir);
      return;
    }

    // 2. 缓存中没有则从网络加载
    wx.request({
      url: getApp().globalData.server_url + `get_question?bank_id=${this.data.bankId}&question_id=${qId}`,
      success: (res) => {
        if (res.data.code === 200) {
          // 将题目加入缓存
          this.addToCache(qId, res.data.data);
          this.processQuestion({
            ...res.data.data
          });
        } else {
          wx.showToast({
            title: res.data.message || '获取详情失败',
            icon: 'none'
          });
        }
      },
      fail: (err) => {
        wx.showToast({
          title: '加载失败',
          icon: 'none'
        });
      },
      complete: () => {
        this.setData({
          isLoading: false
        });
        // 加载后立即开始预加载下一批题目
        this.preloadNextQuestions(dir);
      }
    });
  },

  // 处理题目数据
  processQuestion(qData) {
    this.setData({
      isProcessing: true
    });
    const qId = this.data.questionIds[this.data.currentIndex];
    const question = this.analyzeQuestion(qId, qData);

    // 如果是背题模式，直接显示正确答案
    if (this.data.roteLearningMode) {
      const correctAnswer = qData["answer"];
      const formattedCorrectAnswer = Array.isArray(correctAnswer) ?
        correctAnswer.sort().join('') :
        String(correctAnswer);

      // 设置正确答案状态
      question.options = question.options.map(option => {
        const isCorrect = formattedCorrectAnswer.includes(option.value);
        return {
          ...option,
          isCorrect: isCorrect,
          disabled: true,
          checked: isCorrect
        };
      });

      this.setData({
        isProcessing: false,
        question,
        submitAnswers: formattedCorrectAnswer,
        result: {
          correct: true,
          correct_answer: correctAnswer,
          basis: qData.basis,
        },
        isAnswerSubmitted: true
      });
      return;
    }

    // 获取当前题目的历史记录
    const history = this.data.questionHistory[this.data.currentIndex];
    // 如果存在历史记录，恢复答题状态
    if (history) {
      const correctAnswer = qData["answer"];
      const formattedCorrectAnswer = Array.isArray(correctAnswer) ?
        correctAnswer.sort().join('') :
        String(correctAnswer);

      question.options = question.options.map(option => {
        const isCorrect = formattedCorrectAnswer.includes(option.value);
        const isSelected = history.answer.includes(option.value);

        if (this.data.mode === 'simulate' && !this.data.showResultsFlag) {
          return {
            ...option,
            disabled: true,
            checked: isSelected
          };
        }

        return {
          ...option,
          isCorrect: isCorrect,
          isWrong: isSelected && !isCorrect,
          disabled: true,
          checked: isSelected
        };
      });

      this.setData({
        isProcessing: false,
        question,
        submitAnswers: history.answer,
        result: {
          correct: history.correct,
          correct_answer: correctAnswer,
          basis: qData.basis,
        },
        isAnswerSubmitted: true
      });
    } else {
      this.setData({
        isProcessing: false,
        question,
        selectedAnswers: [],
        isAnswerSubmitted: false,
        result: null
      });
    }
  },

  submitAnswer(e) {
    if (this.data.isLoading || this.data.roteLearningMode) return;

    // 检查是否至少选择了一个答案
    if (this.data.selectedAnswers.length === 0) {
      wx.showToast({
        title: '请选择答案',
        icon: 'error'
      });
      return;
    }

    this.setData({
      isLoading: true
    });

    const sortedAnswers = [...this.data.selectedAnswers].sort((a, b) => a.localeCompare(b));
    const answer = sortedAnswers.join('');
    const qId = this.data.questionIds[this.data.currentIndex];
    const currentQuestion = this.data.question;

    // 1. 前端立即处理答题结果
    const correctAnswer = currentQuestion.answer; // 从题目数据中获取正确答案
    const formattedCorrectAnswer = Array.isArray(correctAnswer) ?
      correctAnswer.sort().join('') :
      String(correctAnswer);
    const isCorrect = answer === formattedCorrectAnswer;
    const type = currentQuestion.question_type;

    // 更新界面状态
    const updateData = {
      submitAnswers: answer,
      result: {
        correct: isCorrect,
        correct_answer: correctAnswer,
        basis: currentQuestion.basis
      },
      isAnswerSubmitted: true,
      isLoading: false
    };

    // 题型答题数统计
    if (this.data.typeNavigation &&
      Object.keys(this.data.typeNavigation).length > 0) {
      updateData[`typeNavigation.${type}.answered`] = (this.data.typeNavigation[type]?.answered || 0) + 1;
    }

    // 在非模拟模式下更新选项状态
    if (this.data.mode !== 'simulate') {
      const options = currentQuestion.options.map(option => {
        const optionCorrect = formattedCorrectAnswer.includes(option.value);
        const isSelected = this.data.selectedAnswers.includes(option.value);
        return {
          ...option,
          isCorrect: optionCorrect,
          isWrong: isSelected && !optionCorrect,
          disabled: true,
          checked: isSelected
        };
      });
      updateData['question.options'] = options;
    }

    this.setData(updateData);

    // 2. 更新本地记录
    const newHistory = {
      ...this.data.questionHistory,
      [this.data.currentIndex]: {
        correct: isCorrect,
        answer,
        seed: this.data.shuffleSeed // 保存当前种子
      }
    };
    this.setData({
      questionHistory: newHistory
    });

    if (this.data.mode === 'sequential' || this.data.mode === 'random') {
      this.saveQuestionHistory();
    }

    // 3. 模拟考试模式特殊处理
    if (this.data.mode === 'simulate' && !isCorrect) {
      const currentQuestionRecord = {
        qId,
        qText: currentQuestion.question_text,
        qType: currentQuestion.questionTypeClass
      };
      this.data.quizResults.push(currentQuestionRecord);

      // 根据题型扣分
      let minusScore = 0;
      if (currentQuestion.questionTypeClass === 'single-choice') {
        minusScore = this.data.quizScqScore;
      } else if (currentQuestion.questionTypeClass === 'multiple-choice') {
        minusScore = this.data.quizMcqScore;
      } else if (currentQuestion.questionTypeClass === 'true-false') {
        minusScore = this.data.quizTofScore;
      }
      this.data.quizScore = this.data.quizScore - minusScore;
    }

    // 4. 统计错题
    if (!isCorrect) {
      this.addWrong(qId);
    }

    // 5. 更新统计数据
    const statsKey = `stats_${this.data.bankId}`;
    let stats = wx.getStorageSync(statsKey) || {
      answeredCount: 0,
      wrongCount: 0,
      correctRate: 0
    };

    stats.answeredCount += 1;
    if (!isCorrect) {
      stats.wrongCount += 1;
    }
    stats.correctRate = this.calculateCorrectRate(stats.answeredCount, stats.wrongCount);
    wx.setStorageSync(statsKey, stats);
    this.setData({
      stats
    });

    // 6. 更新进度
    this.updateProgress(Object.keys(newHistory).length, this.data.questionIds.length);
    this.saveModeIndex(this.data.mode, this.data.currentIndex + 1);

    // 7. 后台发送统计请求（不影响用户操作）
    wx.request({
      url: getApp().globalData.server_url + 'check_answer',
      method: 'POST',
      data: {
        bank_id: this.data.bankId,
        question_id: qId,
        answer: answer,
        wx_openId: this.data.wx_openId
      },
      header: {
        'Content-Type': 'application/json'
      },
      success: (res) => {
        // 可在此处理服务器返回的额外数据（如果有）
      },
      fail: (err) => {
        console.error('答案统计提交失败:', err);
      }
    });

    // 8. 自动切题逻辑
    if (this.data.mode === 'simulate') {
      this.nextQuestion();
    } else if (this.data.autoNext && isCorrect) {
      const lastIndex = this.data.currentIndex;
      setTimeout(() => {
        if (lastIndex === this.data.currentIndex) {
          this.nextQuestion();
        }
      }, 1000);
    }
  },

  // 添加题目到缓存（FIFO策略）
  addToCache(qId, qData) {
    const {
      questionCache,
      cacheQueue,
      cacheSize
    } = this.data;

    // 如果缓存已存在该题目，先移除旧记录
    if (questionCache[qId]) {
      const index = cacheQueue.indexOf(qId);
      if (index > -1) {
        cacheQueue.splice(index, 1);
      }
    }

    // 如果缓存已满，移除最旧的题目（队列第一个）
    if (cacheQueue.length >= cacheSize) {
      const oldestKey = cacheQueue.shift();
      delete questionCache[oldestKey];
    }

    // 添加新题目到缓存和队列末尾
    questionCache[qId] = qData;
    cacheQueue.push(qId);

    this.setData({
      questionCache,
      cacheQueue
    });
  },

  // 预加载下一批题目
  preloadNextQuestions(direction) {
    if (this.data.isPreloading) return;

    // 计算需要预加载的题目范围
    const currentIndex = this.data.currentIndex;
    const totalQuestions = this.data.questionIds.length;
    let preloadIds = [];

    // 根据方向决定预加载哪些题目
    if (direction === 'forward') {
      // 向前浏览时，预加载后面3道，前面1道
      const forwardCount = Math.min(3, totalQuestions - currentIndex - 1);
      const backwardCount = Math.min(1, currentIndex);

      // 预加载前面的题目
      for (let i = 1; i <= backwardCount; i++) {
        const prevIndex = currentIndex - i;
        if (prevIndex >= 0) {
          const qId = this.data.questionIds[prevIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }

      // 预加载后面的题目
      for (let i = 1; i <= forwardCount; i++) {
        const nextIndex = currentIndex + i;
        if (nextIndex < totalQuestions) {
          const qId = this.data.questionIds[nextIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }
    } else if (direction === 'backward') {
      // 向后浏览时，预加载前面3道，后面1道
      const backwardCount = Math.min(3, currentIndex);
      const forwardCount = Math.min(1, totalQuestions - currentIndex - 1);

      // 预加载后面的题目
      for (let i = 1; i <= forwardCount; i++) {
        const nextIndex = currentIndex + i;
        if (nextIndex < totalQuestions) {
          const qId = this.data.questionIds[nextIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }

      // 预加载前面的题目
      for (let i = 1; i <= backwardCount; i++) {
        const prevIndex = currentIndex - i;
        if (prevIndex >= 0) {
          const qId = this.data.questionIds[prevIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }
    } else {
      // 无明确方向时，预加载前后各2道
      const forwardCount = Math.min(2, totalQuestions - currentIndex - 1);
      const backwardCount = Math.min(2, currentIndex);

      // 预加载前面的题目
      for (let i = 1; i <= backwardCount; i++) {
        const prevIndex = currentIndex - i;
        if (prevIndex >= 0) {
          const qId = this.data.questionIds[prevIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }

      // 预加载后面的题目
      for (let i = 1; i <= forwardCount; i++) {
        const nextIndex = currentIndex + i;
        if (nextIndex < totalQuestions) {
          const qId = this.data.questionIds[nextIndex];
          if (!this.data.questionCache[qId] && !preloadIds.includes(qId)) {
            preloadIds.push(qId);
          }
        }
      }
    }

    if (preloadIds.length === 0) {
      return;
    }

    this.setData({
      isPreloading: true
    });
    console.log('预加载题目方向:', direction, '题目:', preloadIds); // 调试用

    // 批量预加载题目
    this.preloadQuestions(preloadIds);
  },

  // 批量预加载题目
  preloadQuestions(qIds) {
    const requests = qIds.map(qId => {
      return new Promise((resolve) => {
        wx.request({
          url: getApp().globalData.server_url + `get_question?bank_id=${this.data.bankId}&question_id=${qId}`,
          success: (res) => {
            if (res.data.code === 200) {
              this.addToCache(qId, res.data.data);
            }
            resolve();
          },
          fail: () => resolve() // 即使失败也继续
        });
      });
    });

    Promise.all(requests).then(() => {
      this.setData({
        isPreloading: false
      });
    });
  },

  // 加载题目历史记录
  loadQuestionHistory() {
    const historyKey = `questionHistory_${this.data.bankId}_${this.data.mode}`;
    this.setData({
      questionHistory: this.getStorageData(historyKey, {})
    });
  },

  // 保存题目历史记录
  saveQuestionHistory() {
    const historyKey = `questionHistory_${this.data.bankId}_${this.data.mode}`;
    wx.setStorageSync(historyKey, this.data.questionHistory);
  },

  // 清空题目历史记录
  clearQuestionHistory() {
    const historyKey = `questionHistory_${this.data.bankId}_${this.data.mode}`;
    wx.setStorageSync(historyKey, {});
    this.setData({
      questionHistory: {}
    });
  },

  // 保存题目顺序（用于随机模式）
  saveQuestionOrder() {
    const storageKey1 = `questionOrder_${this.data.bankId}_random`;
    const storageKey2 = `typeStartMap_${this.data.bankId}_random`;
    wx.setStorageSync(storageKey1, this.data.questionIds);
    wx.setStorageSync(storageKey2, this.data.typeStartMap);
  },

  nextQuestion() {
    const nextIndex = this.data.currentIndex + 1;
    if (nextIndex < this.data.questionIds.length) {
      this.setData({
        currentIndex: nextIndex
      });
      this.loadQuestion(this.data.questionIds[nextIndex], 'forward');
      this.saveModeIndex(this.data.mode, nextIndex);
    } else {
      wx.showToast({
        title: '后面没有题了',
        icon: 'none'
      });
    }
  },

  showResults() {
    if (Object.keys(this.data.questionHistory).length !== this.data.questionIds.length) {
      wx.showToast({
        title: '还有题没答哦',
        icon: 'error'
      });
      this.showQuestionList();
      return;
    }

    // 将 quizResults 存储到本地
    wx.setStorageSync('tmp_quizResults', this.data.quizResults);
    wx.navigateTo({
      url: `/pages/result/result?bankId=${this.data.bankId}&quizScore=${this.data.quizScore}`
    });
    this.setData({
      showResultsFlag: true
    });
  },

  radioChange(e) {
    const selectedValue = e.detail.value; // 单选返回的是单个 value（如 "A"）
    const options = this.data.question.options.map(item => {
      return {
        ...item,
        checked: item.value === selectedValue // 只有当前项为选中状态
      };
    });

    // 计算提交答案的显示序号
    const submitAnswerDisplay = options
      .filter(item => item.checked)
      .map(item => item.displayValue)
      .sort()
      .join('');

    this.setData({
      selectedAnswers: [selectedValue], // 保持数组格式（和多选一致）
      "question.options": options, // 更新选项列表
      "question.submitAnswerDisplay": submitAnswerDisplay // 更新提交答案显示
    });

    // Auto submit if enabled
    if (this.data.autoSubmit && selectedValue.length > 0) {
      this.submitAnswer();
    }
  },

  checkboxChange(e) {
    const selected = e.detail.value; // 当前选中的 value 数组（如 ["A", "B"]）
    const options = this.data.question.options.map(item => {
      return {
        ...item,
        checked: selected.includes(item.value) // 同步更新 checked 状态
      };
    });

    // 计算提交答案的显示序号
    const submitAnswerDisplay = options
      .filter(item => item.checked)
      .map(item => item.displayValue)
      .sort()
      .join('');

    this.setData({
      selectedAnswers: selected,
      "question.options": options, // 更新选项列表
      "question.submitAnswerDisplay": submitAnswerDisplay // 更新提交答案显示
    });
  },

  goBack() {
    // 返回上一页
    wx.navigateBack();
  },

  onInputId(e) {
    this.setData({
      inputIndex: e.detail.value
    });
  },

  navigateToQuestion(event) {
    const mode = event.currentTarget.dataset.id;
    let targetIndex = 0;
    let direction = 'none';

    if (mode === 'last') {
      targetIndex = this.data.currentIndex - 1;
      direction = 'backward';
      if (targetIndex === -1) {
        wx.showToast({
          title: '已是第一题',
          icon: 'error'
        });
        return;
      }
    } else if (mode === 'next') {
      targetIndex = this.data.currentIndex + 1;
      direction = 'forward';
      if (targetIndex === this.data.questionIds.length) {
        wx.showToast({
          title: '已是最后一题',
          icon: 'error'
        });
        return;
      }
    } else { // 输入指定inputIndex跳转
      if (!this.data.inputIndex || this.data.inputIndex.trim() === '') {
        wx.showToast({
          title: '请输入题号',
          icon: 'error'
        });
        return;
      }
      targetIndex = parseInt(this.data.inputIndex) - 1;
    }

    if (targetIndex >= 0 && targetIndex < this.data.questionIds.length) {
      this.setData({
        currentIndex: targetIndex
      });
      this.loadQuestion(this.data.questionIds[targetIndex], direction);
      this.saveModeIndex(this.data.mode, targetIndex);
    } else {
      wx.showToast({
        title: '无效题目ID',
        icon: 'error'
      });
    }

    this.setData({
      inputIndex: ''
    });
  },

  // 初始化题型导航数据
  initTypeNavigation() {
    if (!this.data.typeStartMap || Object.keys(this.data.typeStartMap).length === 0) {
      this.setData({
        typeNavigation: {}
      });
      return;
    }

    const typeNav = {};
    const sortedIndexes = Object.keys(this.data.typeStartMap)
      .map(Number)
      .sort((a, b) => a - b);

    // 计算每个题型的范围和答题情况
    sortedIndexes.forEach((startIdx, i) => {
      const type = this.data.typeStartMap[startIdx];
      const endIdx = i < sortedIndexes.length - 1 ?
        sortedIndexes[i + 1] :
        this.data.questionIds.length;

      typeNav[type] = {
        count: endIdx - startIdx,
        answered: 0,
        startIndex: startIdx
      };

      // 统计已答题数
      for (let j = startIdx; j < endIdx; j++) {
        if (this.data.questionHistory[j]) {
          typeNav[type].answered++;
        }
      }
    });

    this.setData({
      typeNavigation: typeNav
    });
  },

  // 跳转到指定题型
  jumpToType(e) {
    const type = e.currentTarget.dataset.type;
    const targetIndex = this.data.typeNavigation[type]?.startIndex;

    if (targetIndex !== undefined) {
      this.ensureQuestionLoaded(targetIndex);
      this.setData({
        currentIndex: targetIndex,
        scrollToIndex: targetIndex
      });
      // this.hideQuestionList();
      this.loadQuestion(this.data.questionIds[targetIndex], 'none');
      this.saveModeIndex(this.data.mode, targetIndex);
    } else {
      wx.showToast({
        title: '未找到该题型',
        icon: 'none'
      });
    }
  },

  // 加载统计数据
  loadStats() {
    const statsKey = `stats_${this.data.bankId}`;
    const stats = wx.getStorageSync(statsKey) || {
      answeredCount: 0,
      wrongCount: 0,
      correctRate: 0
    };

    this.setData({
      stats
    });
  },

  // 保存统计数据
  saveStats() {
    const statsKey = `stats_${this.data.bankId}`;
    wx.setStorageSync(statsKey, this.data.stats);
  },

  // 计算错误率
  calculateCorrectRate(answeredCount, wrongCount) {
    return answeredCount === 0 ? 0 : Math.round(((answeredCount - wrongCount) / answeredCount) * 100);
  },

  // 重置统计数据
  resetStats() {
    this.setData({
      stats: {
        answeredCount: 0,
        wrongCount: 0,
        correctRate: 0
      }
    });

    this.saveStats();
    wx.showToast({
      title: '已重置统计数据',
      icon: 'success'
    });
  },

  // 重置答题进度
  resetProgress() {
    if (this.data.mode === 'random') {
      // 随机模式需要重新打乱顺序
      const bankData = wx.getStorageSync(`selectedBankData_${this.data.bankId}`);
      const {
        questionIds,
        typeStartMap
      } = this.shuffleQuestionsByType(bankData.scq_ids, bankData.mcq_ids, bankData.tof_ids);

      this.setData({
        questionIds,
        currentIndex: 0,
        typeStartMap
      });
      this.saveQuestionOrder();
    } else {
      this.setData({
        currentIndex: 0,
      });
    }

    this.clearQuestionHistory();
    this.loadQuestion(this.data.questionIds[0], 'forward');
    this.updateProgress(0, this.data.questionIds.length);
    this.saveModeIndex(this.data.mode, 0);
    this.initTypeNavigation();
    wx.showToast({
      title: '已重置答题进度',
      icon: 'success'
    });
  },

  // 添加收藏
  addFavorite() {
    const currentQid = this.data.questionIds[this.data.currentIndex];
    const isFavorited = !!this.data.favoriteQuestions[currentQid];
    const timestamp = Date.now();

    if (isFavorited) {
      delete this.data.favoriteQuestions[currentQid];
      this.setData({
        ['question.questionFavorite']: 0
      });
    } else {
      this.data.favoriteQuestions[currentQid] = timestamp;
      this.setData({
        ['question.questionFavorite']: 1
      });
    }

    wx.setStorageSync(`favoriteQuestions_${this.data.bankId}`, this.data.favoriteQuestions);
    wx.showToast({
      title: isFavorited ? '已取消收藏' : '已加入收藏',
      icon: 'success',
      duration: 600
    });
  },

  // 添加错题
  addWrong(qId) {
    if (this.data.wrongQuestions[qId]) {
      this.data.wrongQuestions[qId] += 1;
    } else {
      this.data.wrongQuestions[qId] = 1;
    }

    wx.setStorageSync(`wrongQuestions_${this.data.bankId}`, this.data.wrongQuestions);

    if (this.data.mode !== "simulate") {
      wx.showToast({
        title: '已加入错题本',
        icon: 'success',
        duration: 600
      });
    }
  },

  // 清空列表
  emptyList() {
    if (this.data.mode === 'favorite') {
      this.setData({
        favoriteQuestions: {}
      });
      wx.setStorageSync(`favoriteQuestions_${this.data.bankId}`, {});
      wx.showToast({
        title: '收藏清空成功',
        icon: 'success',
        duration: 1000
      });
      setTimeout(() => {
        wx.navigateBack();
      }, 1000);
    } else if (this.data.mode === 'wrong') {
      this.setData({
        wrongQuestions: {}
      });
      wx.setStorageSync(`wrongQuestions_${this.data.bankId}`, {});
      wx.showToast({
        title: '错题清空成功',
        icon: 'success',
        duration: 1000
      });
      setTimeout(() => {
        wx.navigateBack();
      }, 1000);
    }
  },

  askAI() {
    if (!this.data.question || !this.data.submitAnswers) {
      wx.showToast({
        title: '题目或答案为空',
        icon: 'error',
        duration: 600
      });
      return;
    }

    this.setData({
      isLoading: true
    });

    const qTable = this.data.bankId; // 当前题库
    const qId = this.data.questionIds[this.data.currentIndex]; // 当前题目 ID
    const answer = this.data.submitAnswers; // 用户提交的答案

    wx.request({
      url: getApp().globalData.server_url + 'ask_ai',
      method: 'POST',
      data: {
        bank_id: qTable,
        question_id: qId,
        user_answer: answer
      },
      header: {
        'Content-Type': 'application/json'
      },
      success: (res) => {
        if (res.data.code === 200) {
          const aiResponse = "以下内容来自于AI，请自我辨别其正确性！\r\n\r\n" + res.data.data.response || 'AI 未提供有效反馈';
          // 设置到 result.basis 中
          const updatedResult = this.data.result;
          updatedResult.basis = aiResponse;
          // 更新数据
          this.setData({
            result: updatedResult
          });
        } else {
          wx.showToast({
            title: res.data.message || 'AI 请求失败',
            icon: 'error'
          });
        }
      },
      fail: (err) => {
        wx.showToast({
          title: '无法连接到服务器',
          icon: 'error'
        });
      },
      complete: () => {
        this.setData({
          isLoading: false
        }); // 启用按钮
      }
    });
  },

  updateProgress(index, sum) {
    const progress = ((index / sum) * 100).toFixed(2);
    this.setData({
      progress
    });
  },

  analyzeQuestion(qId, qData) {
    const regex = /<img[^>]+src=['"]([^'"]+)['"][^>]*>/; // 匹配 <img> 标签的正则
    // 设置题目类型样式和是否收藏
    qData['questionTypeClass'] = this.getQuestionTypeClass(qData.question_type);
    qData['questionFavorite'] = this.data.favoriteQuestions[qId] ? 1 : 0;

    // 匹配题干中的 <img> 标签
    qData['question_img'] = "";
    let qMatch = qData['question_text'].match(regex);
    if (qMatch) {
      // 提取图片 URL 并保存到 question_img 字段
      qData['question_img'] = qMatch[1];
      // 去除题干中的 <img> 标签部分
      qData['question_text'] = qData['question_text'].replace(regex, '');
    }

    let options = [];
    if (Array.isArray(qData['options'])) {
      options = qData['options'].map((option, index) => {
        // 检查是否包含 <img> 标签
        // 确保option是字符串
        const optionText = typeof option === 'string' ? option : String(option);
        const imgMatch = optionText.match(regex);
        const isImage = !!imgMatch;
        const content = isImage ? imgMatch[1] : optionText; // 如果是图片，提取 src

        return {
          value: String.fromCharCode(65 + index), // A, B, C...
          isImage, // 是否为图片
          content, // 图片 URL 或纯文本
          checked: false, // 初始化checked属性
          disabled: false, // 初始化disabled属性
          isCorrect: false, // 初始化isCorrect属性
          isWrong: false // 初始化isWrong属性
        };
      });
    }
    qData['options'] = options;

    // 在分析完成后根据需求打乱选项
    const history = this.data.questionHistory[this.data.currentIndex];
    const useSeed = history && history.seed !== undefined ? history.seed : this.data.shuffleSeed;
    // console.log(qData['options']);
    if (useSeed !== -1 && !this.data.roteLearningMode && qData['questionTypeClass'] !== 'true-false') {
      qData['options'] = this.shuffleOptionsWithSeed(options, useSeed, qId);
    }
    // console.log(qData['options']);
    // 为每个选项添加显示序号（按当前顺序定义显示的ABCD）
    qData['correctAnswerDisplay'] = []; // 正确答案的显示序号数组
    qData['submitAnswerDisplay'] = []; // 提交答案的显示序号数组

    qData['options'] = qData['options'].map((option, index) => {
      const displayValue = String.fromCharCode(65 + index); // 显示的ABCD序号

      // 如果option.value在qData["answer"]中，添加到correctAnswerDisplay
      const correctAnswer = qData["answer"];
      const formattedCorrectAnswer = Array.isArray(correctAnswer) ?
        correctAnswer.sort().join('') : String(correctAnswer);

      if (formattedCorrectAnswer.includes(option.value)) {
        qData['correctAnswerDisplay'].push(displayValue);
      }

      // 如果history存在且option.value在history.answer中，添加到submitAnswerDisplay
      if (history) {
        if (history.answer.includes(option.value)) {
          qData['submitAnswerDisplay'].push(displayValue);
        }
      }

      return {
        ...option,
        displayValue // 显示定义的ABCD序号
      };
    });

    // 排序显示序号
    qData['correctAnswerDisplay'] = qData['correctAnswerDisplay'].sort().join('');
    qData['submitAnswerDisplay'] = qData['submitAnswerDisplay'].sort().join('');

    // 返回处理后的数据
    return qData;
  },

  isImageUrl: function (option) {
    return /\.(jpg|jpeg|png|gif|bmp)$/i.test(option);
  },

  previewImage(e) {
    const currentUrl = this.data.question.question_img; // 当前图片的URL
    wx.previewImage({
      current: currentUrl, // 当前显示图片的http链接
      urls: [currentUrl] // 需要预览的图片http链接列表
    });
  },

  // 判断是否是正确答案
  isCorrectAnswer: function (value) {
    if (!this.data.result) return false;
    return this.data.result.correct_answer.includes(value);
  },

  // 判断是否是错误答案（用户选了但不对）
  isWrongAnswer: function (value) {
    if (!this.data.result || this.data.result.correct) return false;
    return this.data.submitAnswers.includes(value) &&
      !this.data.result.correct_answer.includes(value);
  },

  // 获取选项文本样式类
  getOptionTextClass: function (value) {
    if (!this.data.result) return 'option-text-normal';

    if (this.isCorrectAnswer(value)) {
      return 'option-text-correct';
    } else if (this.isWrongAnswer(value)) {
      return 'option-text-wrong';
    }
    return 'option-text-normal';
  },

  // 触摸开始事件
  handleTouchStart: function (e) {
    this.setData({
      touchStartX: e.touches[0].clientX,
      touchStartY: e.touches[0].clientY
    });
  },

  // 触摸移动事件
  handleTouchMove: function (e) {
    this.setData({
      touchEndX: e.touches[0].clientX,
      touchEndY: e.touches[0].clientY
    });
  },

  // 触摸结束事件
  handleTouchEnd: function (e) {
    const {
      touchStartX,
      touchStartY,
      touchEndX,
      touchEndY
    } = this.data;
    const threshold = wx.getWindowInfo().windowWidth * 0.2; // 滑动阈值，单位px 屏幕宽度的20% 
    const minHorizontalRatio = 2; // 水平/垂直滑动距离的最小比值

    // 计算滑动距离
    const deltaX = touchEndX - touchStartX;
    const deltaY = touchEndY - touchStartY;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);

    // 只有当水平滑动距离足够大，且水平滑动距离明显大于垂直滑动距离时，才执行切换
    if (absDeltaX > threshold && absDeltaX > absDeltaY * minHorizontalRatio) {
      // 向右滑动（上一题）
      if (deltaX < 0) {
        this.navigateToQuestion({
          currentTarget: {
            dataset: {
              id: 'next'
            }
          }
        });
      }
      // 向左滑动（下一题）
      else {
        this.navigateToQuestion({
          currentTarget: {
            dataset: {
              id: 'last'
            }
          }
        });
      }
    }

    // 重置触摸位置
    this.setData({
      touchStartX: 0,
      touchStartY: 0,
      touchEndX: 0,
      touchEndY: 0
    });
  },

  // 显示题目列表弹窗
  showQuestionList() {
    this.ensureQuestionLoaded(this.data.currentIndex);
    this.setData({
      showQuestionListModal: true,
      scrollToIndex: this.data.currentIndex
    });
    // 创建动画
    const animation = wx.createAnimation({
      duration: 300,
      timingFunction: 'ease'
    });

    this.animation = animation;
    animation.translateY(0).step();

    this.setData({
      qListAnimationData: animation.export()
    });
  },

  // 隐藏题目列表弹窗
  hideQuestionList() {
    this.animation.translateY('100%').step();

    this.setData({
      qListAnimationData: this.animation.export()
    });

    setTimeout(() => {
      this.setData({
        showQuestionListModal: false
      });
    }, 300);
  },

  // 阻止弹窗背景滚动
  preventTouchMove() {
    return;
  },

  // 初始加载题目
  loadInitialQuestions(index) {
    const {
      questionIds,
      loadRange,
      questionListIds
    } = this.data;

    // 如果questionListIds为空数组（首次加载），从0开始
    // 否则从当前末尾索引+1开始加载
    const start = questionListIds.length > 0 ?
      questionListIds[questionListIds.length - 1] + 1 :
      0;
    const end = Math.min(questionIds.length, index + loadRange);

    this.setData({
      questionListIds: [...questionListIds, ...Array.from({
          length: end - start
        },
        (_, i) => start + i
      )]
    });
  },

  // 向下滚动加载（到达底部）
  loadLowerQuestions() {
    const {
      isListLoading,
      questionListIds,
      questionIds,
      loadRange
    } = this.data;
    const lastIndex = questionListIds[questionListIds.length - 1];
    if (isListLoading || lastIndex >= questionIds.length - 1) return;

    this.setData({
      isListLoading: true
    });

    // 模拟异步加载
    setTimeout(() => {
      const newEnd = Math.min(
        questionIds.length,
        lastIndex + loadRange + 1
      );
      const newIndexes = Array.from({
          length: newEnd - lastIndex - 1
        },
        (_, i) => lastIndex + 1 + i
      );

      this.setData({
        questionListIds: [...questionListIds, ...newIndexes],
        isListLoading: false
      });
    }, 200);
  },

  // 在切换题目时确保题目在已加载范围内
  ensureQuestionLoaded(index) {
    const {
      questionListIds
    } = this.data;
    if (!questionListIds.length || index < questionListIds[0] || index > questionListIds[questionListIds.length - 1]) {
      this.loadInitialQuestions(index); // 重新以该题目为中心加载
    }
  },

  // 选择题目
  selectQuestion(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({
      currentIndex: index
    });
    // this.hideQuestionList();
    this.loadQuestion(this.data.questionIds[index], 'none');
    this.saveModeIndex(this.data.mode, index);
  },

  showSettingsModal() {
    this.setData({
      showSettingsModal: true
    });

    // Create animation
    const animation = wx.createAnimation({
      duration: 300,
      timingFunction: 'ease'
    });
    this.settingsAnimation = animation;
    animation.translateY(0).step();
    this.setData({
      settingsAnimationData: animation.export()
    });
  },

  hideSettingsModal() {
    this.settingsAnimation.translateY('100%').step();
    this.setData({
      settingsAnimationData: this.settingsAnimation.export()
    });

    setTimeout(() => {
      this.setData({
        showSettingsModal: false
      });
    }, 300);
  },

  toggleAutoSubmit() {
    this.setData({
      autoSubmit: !this.data.autoSubmit
    });
    this.saveSettings();
  },

  toggleAutoNext() {
    this.setData({
      autoNext: !this.data.autoNext
    });
    this.saveSettings();
  },

  toggleRoteLearningMode() {
    this.setData({
      roteLearningMode: !this.data.roteLearningMode
    });
    this.saveSettings();
    this.loadQuestion(this.data.questionIds[this.data.currentIndex], 'forward');
  },

  saveSettings() {
    wx.setStorageSync('quizSettings', {
      autoSubmit: this.data.autoSubmit,
      autoNext: this.data.autoNext,
      roteLearningMode: this.data.roteLearningMode,
      fontSize: this.data.fontSize,
      optionShuffle: this.data.optionShuffle,
      shuffleSeed: this.data.shuffleSeed
    });
  },

  // 调整字号方法
  adjustFontSize: function (e) {
    const delta = parseInt(e.currentTarget.dataset.delta);
    let newSize = this.data.fontSize + delta;

    // 限制在最小和最大值之间
    newSize = Math.max(this.data.minFontSize, Math.min(this.data.maxFontSize, newSize));

    this.setData({
      fontSize: newSize
    });
    this.setDynamicFontSize();
    this.saveSettings();
  },

  // 在页面渲染时设置CSS变量
  setDynamicFontSize() {
    const query = wx.createSelectorQuery();
    query.select('.container').boundingClientRect();
    query.exec((res) => {
      if (res[0]) {
        const fontSizeInRpx = this.data.fontSize * 2;

        this.setData({
          'customStyle': `--question-font-size: ${fontSizeInRpx}rpx;`
        });
      }
    });
  },

  // 生成基于时间的随机种子
  generateSeed() {
    return Math.floor(Math.random() * 1000000);
  },

  // 基于种子和题目ID生成确定性随机数
  seededRandom(seed, qId) {
    // 如果种子为-1，表示无打乱，直接返回0
    if (seed === -1) return 0;

    // 使用更复杂的哈希函数，结合种子和题目ID
    let hash = this.hashString(seed.toString() + qId);

    // 使用线性同余生成器 (LCG) 算法
    const a = 1664525;
    const c = 1013904223;
    const m = 4294967296; // 2^32

    hash = (a * hash + c) % m;

    // 返回0-1之间的浮点数
    return hash / m;
  },

  // 字符串哈希函数
  hashString(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // 转换为32位整数
    }
    return Math.abs(hash);
  },

  // 改进的Fisher-Yates洗牌算法
  shuffleOptionsWithSeed(options, seed, qId) {
    const shuffledOptions = [...options];

    // 使用改进的洗牌算法
    for (let i = shuffledOptions.length - 1; i > 0; i--) {
      // 为每个位置生成不同的随机数
      const randomValue = this.seededRandom(seed, qId + i.toString() + i);
      const j = Math.floor(randomValue * (i + 1));
      // 交换元素
      [shuffledOptions[i], shuffledOptions[j]] = [shuffledOptions[j], shuffledOptions[i]];
    }

    return shuffledOptions;
  },

  // 添加选项打乱切换函数
  toggleOptionShuffle() {
    const newShuffleState = !this.data.optionShuffle;
    const newSeed = newShuffleState ? this.generateSeed() : -1;

    this.setData({
      optionShuffle: newShuffleState,
      shuffleSeed: newSeed
    });

    this.saveSettings();

    // 重新加载当前题目以应用新的设置
    this.loadQuestion(this.data.questionIds[this.data.currentIndex], 'forward');
  },
});