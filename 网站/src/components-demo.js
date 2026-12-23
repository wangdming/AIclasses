window.addEventListener('DOMContentLoaded', () => {
  const ui = window.WswyUI;
  document.getElementById('demo-toast').addEventListener('click', () => ui.toast('保存成功'));
  document.getElementById('demo-dialog').addEventListener('click', async () => ui.toast(await ui.confirm({ title: '确认操作', message: '这是可复用的站内对话框。' }) ? '已确认' : '已取消'));
  document.getElementById('demo-danger').addEventListener('click', async () => ui.toast(await ui.confirm({ title: '确认删除', message: '请确认要执行此操作。', confirmLabel: '删除', danger: true }) ? '已删除' : '已取消'));
  document.getElementById('demo-busy').addEventListener('click', () => { const task = ui.busy('正在处理示例任务…'); window.setTimeout(() => { task.end(true, false); ui.toast('任务完成'); }, 1100); });
});
