Page({
  data: {
    mode: 'browse', // 由options传入，'browse'或'search'
    bankId: null,

    // 题目列表数据
    questions: [],
    isLoading: false,
    hasMore: true,
    page: 1,
    pageSize: 10,

    // 搜索相关数据
    query: '',
    searchTypes: [{
        name: '题干',
        value: 'text'
      },
      {
        name: '选项',
        value: 'option'
      },
      {
        name: '所有',
        value: 'all'
      }
    ],
    searchTypeIndex: 0,
    searching: false,

    // 筛选相关数据
    typeOptions: [{
        name: '全部题型',
        value: ''
      },
      {
        name: '单选题',
        value: '单选题'
      },
      {
        name: '多选题',
        value: '多选题'
      },
      {
        name: '判断题',
        value: '判断题'
      }
    ],
    typeIndex: 0,
    difficultyOptions: [{
        name: '全部难度',
        value: '0,100'
      },
      {
        name: '简单',
        value: '0,30'
      },
      {
        name: '中等',
        value: '30,70'
      },
      {
        name: '困难',
        value: '70,100'
      }
    ],
    difficultyIndex: 0,
    sortOptions: [{
        name: '默认排序',
        value: 'question_id,asc'
      },
      {
        name: '题号升序',
        value: 'question_id,asc'
      },
      {
        name: '题号降序',
        value: 'question_id,desc'
      },
      {
        name: '难度升序',
        value: 'difficulty,asc'
      },
      {
        name: '难度降序',
        value: 'difficulty,desc'
      }
    ],
    sortIndex: 0
  },

  onLoad(options) {
    this.setData({
      bankId: options.bankId,
      mode: options.mode || 'browse'
    });

    if (this.data.mode === 'browse') {
      this.loadQuestions(true);
    }
  },

  // 加载题目列表
  loadQuestions(reset = false) {
    if (this.data.isLoading || (!reset && !this.data.hasMore)) return;

    this.setData({
      isLoading: true
    });

    const page = reset ? 1 : this.data.page;
    const [sortField, sortOrder] = this.data.sortOptions[this.data.sortIndex].value.split(',');
    const [difficultyMin, difficultyMax] = this.data.difficultyOptions[this.data.difficultyIndex].value.split(',').map(Number);

    wx.request({
      url: getApp().globalData.server_url + 'bank/browse_questions',
      method: 'GET',
      data: {
        bank_id: this.data.bankId,
        page: page,
        page_size: this.data.pageSize,
        question_type: this.data.typeIndex > 0 ? this.data.typeOptions[this.data.typeIndex].value : '',
        difficulty_min: difficultyMin,
        difficulty_max: difficultyMax,
        sort_field: sortField,
        sort_order: sortOrder
      },
      success: (res) => {
        if (res.data.code === 200) {
          const newQuestions = this.processQuestions(res.data.data.questions);
          const updatedQuestions = reset ? newQuestions : [...this.data.questions, ...newQuestions];
          const hasMore = page < res.data.data.pagination.total_pages;

          this.setData({
            questions: updatedQuestions,
            page: page,
            hasMore: hasMore
          });
        } else {
          wx.showToast({
            title: res.data.message || '加载失败',
            icon: 'none'
          });
        }
      },
      fail: (err) => {
        wx.showToast({
          title: '网络错误',
          icon: 'none'
        });
      },
      complete: () => {
        this.setData({
          isLoading: false
        });
      }
    });
  },

  // 搜索题目
  search() {
    const {
      query,
      searchTypes,
      searchTypeIndex
    } = this.data;

    if (!query.trim()) {
      this.setData({
        questions: []
      });
      wx.showToast({
        title: '请输入搜索关键词',
        icon: 'none'
      });
      return;
    }

    this.setData({
      searching: true
    });

    wx.request({
      url: getApp().globalData.server_url + `search_question?bank_id=${this.data.bankId}&query=${query}&search_type=${searchTypes[searchTypeIndex].value}`,
      success: (res) => {
        if (res.data.code === 200) {
          this.setData({
            questions: this.processQuestions(res.data.data)
          });
        } else if (res.data.code === 404) {
          this.setData({
            questions: []
          });
          wx.showToast({
            title: '搜索结果为空',
            icon: 'error'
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
          title: '网络错误',
          icon: 'none'
        });
      },
      complete: () => {
        this.setData({
          searching: false
        });
      }
    });
  },

  // 处理题目数据统一格式
  processQuestions(questions) {
    // 匹配图片标签的正则表达式
    const imgRegex = /<img[^>]+src=['"]([^'"]+)['"][^>]*>/g;

    // 替换图片标签为统一提示
    const replaceImages = (text) => {
      if (!text) return text;
      return text.replace(imgRegex, '[图片](点击查看)');
    };

    return questions.map(item => {
      // 处理题目文本中的图片
      const processedQuestionText = replaceImages(item.question_text);

      // 处理选项中的图片
      const processedOptions = item.options ? item.options.map((option, idx) => {
        return {
          value: replaceImages(option),
          label: String.fromCharCode(65 + idx),
          // 保留原始选项内容，可能在其他地方需要使用
          rawValue: option
        };
      }) : [];

      return {
        ...item,
        question_text: processedQuestionText,
        showAnswer: false,
        question_type_class: this.getQuestionTypeClass(item.question_type),
        options: processedOptions,
        // 保留原始题目文本，可能在其他地方需要使用
        rawQuestionText: item.question_text
      };
    });
  },

  // 筛选条件变化
  changeType(e) {
    this.setData({
      typeIndex: e.detail.value
    });
    this.loadQuestions(true);
  },

  changeDifficulty(e) {
    this.setData({
      difficultyIndex: e.detail.value
    });
    this.loadQuestions(true);
  },

  changeSort(e) {
    this.setData({
      sortIndex: e.detail.value
    });
    this.loadQuestions(true);
  },

  // 搜索相关
  onInput(e) {
    this.setData({
      query: e.detail.value
    });
  },

  changeSearchType(e) {
    this.setData({
      searchTypeIndex: e.detail.value
    });
  },

  // 加载更多
  loadMore() {
    if (this.data.hasMore && !this.data.isLoading) {
      this.setData({
        page: this.data.page + 1
      });
      this.loadQuestions();
    }
  },

  // 题目操作
  toggleAnswer(e) {
    const index = e.currentTarget.dataset.index;
    const key = `questions[${index}].showAnswer`;
    this.setData({
      [key]: !this.data.questions[index].showAnswer
    });
  },

  goToQuestionPage(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/question/question?mode=review&bankId=${this.data.bankId}&id=${id}`
    });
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
  }
});