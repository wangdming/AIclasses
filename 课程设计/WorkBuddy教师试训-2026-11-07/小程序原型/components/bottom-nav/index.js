Component({
  properties: {
    role: {type: String, value: ''},
    current: {type: String, value: 'work'}
  },
  methods: {
    work() {
      if (this.data.current === 'work') return;
      const url = this.data.role === 'teacher' ? '/pages/assignments/index' : '/pages/parent-home/index';
      wx.redirectTo({url});
    },
    me() {
      if (this.data.current === 'me') return;
      wx.redirectTo({url: '/pages/me/index'});
    }
  }
});
