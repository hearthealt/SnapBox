const ACCOUNT_PAGE = '/pages/account/index';

export function openPage(url: string): void {
  const message = () => wx.showToast({ title: url === ACCOUNT_PAGE ? '打不开资料页，请重试' : '打不开页面，请重试', icon: 'none' });
  try {
    wx.navigateTo({ url, fail(error) {
      // 模拟器沿用了旧的页面注册表时，让页面入口提供同样的修复提示。
      if (wx.getDeviceInfo?.().platform === 'devtools' && /unregistered page|page .*not found/i.test(error.errMsg)) {
        wx.showModal({ title: url === ACCOUNT_PAGE ? '登录页未加载' : '页面未加载',
          content: '请清除编译缓存，再点击「编译」。', showCancel: false });
        return;
      }
      message();
    } });
  } catch { message(); }
}

// 导航不等待会话请求，账号页自行显示恢复进度或重试操作。
export function goLogin(): void { openPage(ACCOUNT_PAGE); }
export function openInbox(): void { wx.switchTab({ url: '/pages/records/index' }); }
export function detail(id: string): void { openPage(`/pages/records/detail?id=${encodeURIComponent(id)}`); }
export function editor(id?: string): void { openPage('/pages/records/edit' + (id ? '?id=' + encodeURIComponent(id) : '')); }
export function backToInbox(): void { wx.navigateBack({ fail: openInbox }); }
