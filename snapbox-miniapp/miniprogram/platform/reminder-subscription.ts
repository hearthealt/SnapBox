/** 必须在用户点保存的事件里调用，不能等 HTTP 请求返回后才弹授权。 */
export function requestReminderSubscription(templateId: string): Promise<boolean> {
  const request = wx.requestSubscribeMessage;
  if (typeof request !== 'function') return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 60_000);
    const finish = (accepted: boolean) => { clearTimeout(timer); resolve(accepted); };
    try {
      request.call(wx, {
        tmplIds: [templateId],
        success: (result) => finish(result?.[templateId] === 'accept'),
        fail: () => finish(false),
      });
    } catch { finish(false); }
  });
}
