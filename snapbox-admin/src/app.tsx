import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, App, Avatar, Button, Drawer, Form, Input, Spin, Tooltip } from 'antd';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, request, setCsrf, statusText, type Operator } from './api';
import { Brand, Icon, type IconName } from './icons';
const OverviewPage = lazy(() => import('./pages/data').then(m => ({ default: m.OverviewPage })));
const StoragePage = lazy(() => import('./pages/data').then(m => ({ default: m.StoragePage })));
const OperationsPage = lazy(() => import('./pages/data').then(m => ({ default: m.OperationsPage })));
const UsersPage = lazy(() => import('./pages/tables').then(m => ({ default: m.UsersPage })));
const AuditPage = lazy(() => import('./pages/tables').then(m => ({ default: m.AuditPage })));
const SettingsPage = lazy(() => import('./pages/settings').then(m => ({ default: m.SettingsPage })));
const RecordsPage = lazy(() => import('./pages/records').then(m => ({ default: m.RecordsPage })));

const nav: { title: string; items: { path: string; label: string; icon: IconName; ownerOnly?: boolean }[] }[] = [
  { title: '数据', items: [
    { path: '/', label: '总览', icon: 'overview' }, { path: '/users', label: '用户', icon: 'users' },
    { path: '/records', label: '收纳明细', icon: 'records', ownerOnly: true },
    { path: '/storage', label: '收纳与占用', icon: 'storage' },
  ] },
  { title: '系统', items: [
    { path: '/operations', label: '运行状态', icon: 'operations' }, { path: '/settings', label: '设置', icon: 'settings' },
    { path: '/audit', label: '操作审计', icon: 'audit' },
  ] },
];
const pages = nav.flatMap(group => group.items);
const sidebarPreferenceKey = 'snapbox-console-sidebar-collapsed';

function readSidebarPreference() {
  try { return window.localStorage.getItem(sidebarPreferenceKey) === 'true'; }
  catch { return false; }
}

export function ConsoleApp() {
  const { message } = App.useApp();
  const [user, setUser] = useState<Operator | null | undefined>();
  const [bootError, setBootError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Operator>('/auth/me', { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setUser(value);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (!(error instanceof ApiError && error.status === 401)) setBootError(statusText(error));
      setUser(null);
    });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    function reset() {
      setCsrf('');
      if (user) setExpired(true);
      setUser(null);
    }
    window.addEventListener('snapbox-admin-expired', reset);
    return () => window.removeEventListener('snapbox-admin-expired', reset);
  }, [user]);
  const onLogout = useCallback(() => {
    setCsrf(''); setUser(null); setExpired(false);
    void message.success({ key: 'admin-session', content: '已退出登录' });
  }, [message]);

  if (user === undefined) return <div className="center-state"><Spin size="large" aria-label="正在检查登录状态" /></div>;
  if (bootError) return <div className="center-state"><div className="boot-error"><Brand large />
    <Alert type="error" showIcon message={bootError} /><Button onClick={() => { setBootError(''); setUser(undefined); setAttempt(x => x + 1); }}>重试连接</Button>
  </div></div>;
  return <Routes>
    <Route path="/login" element={user ? <SignedInRedirect /> : <Login expired={expired}
      onSignedIn={value => {
        setExpired(false); setUser(value);
        void message.success({ key: 'admin-session', content: '登录成功' });
      }} />} />
    <Route element={user ? <Shell user={user} onLogout={onLogout} /> : <SignInRedirect />}>
      <Route index element={<OverviewPage />} />
      <Route path="users" element={<UsersPage owner={user?.role === 'OWNER'} />} />
      <Route path="records" element={user?.role === 'OWNER' ? <RecordsPage /> : <Navigate to="/" replace />} />
      <Route path="storage" element={<StoragePage />} />
      <Route path="operations" element={<OperationsPage />} />
      <Route path="settings" element={<SettingsPage owner={user?.role === 'OWNER'} />} />
      <Route path="audit" element={<AuditPage />} />
      <Route path="*" element={<div className="block route-missing"><Link to="/">返回总览</Link></div>} />
    </Route>
  </Routes>;
}

function SignInRedirect() {
  const location = useLocation();
  return <Navigate to="/login" replace state={{ from: location.pathname }} />;
}
function SignedInRedirect() {
  const value = (useLocation().state as { from?: unknown } | null)?.from;
  return <Navigate to={typeof value === 'string' && pages.some(page => page.path === value) ? value : '/'} replace />;
}

type LoginFields = { username: string; password: string };
function Login({ expired, onSignedIn }: { expired: boolean; onSignedIn: (operator: Operator) => void }) {
  useEffect(() => { document.title = '管理员登录 | SnapBox'; }, []);
  const [form] = Form.useForm<LoginFields>();
  const { message } = App.useApp();
  const [pending, setPending] = useState(false);
  async function submit(fields: LoginFields) {
    if (pending) return;
    setPending(true);
    try {
      const result = await request<{ user: Operator; csrfToken: string }>('/auth/login', { body: fields });
      form.resetFields(['password']); setCsrf(result.csrfToken); onSignedIn(result.user);
    } catch (e) {
      form.resetFields(['password']);
      void message.error({ key: 'admin-session', content: statusText(e), duration: 4 });
    } finally { setPending(false); }
  }
  return <main className="login-page">
    <div className="login-frame">
      <div className="login-identity"><Brand large /><StorageIllustration /></div>
      <section className="login-panel" aria-label="管理员登录">
        {expired && <Alert type="info" showIcon message="会话已过期，请重新登录。" />}
        <Form layout="vertical" requiredMark={false} form={form} onFinish={submit} disabled={pending}>
          <Form.Item name="username" label="账号" rules={[{ required: true, message: '请输入管理员账号' }]}>
            <Input autoComplete="username" maxLength={64} autoFocus />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password autoComplete="current-password" maxLength={72} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={pending}>登录管理台</Button>
        </Form>
      </section>
    </div>
  </main>;
}

function Navigation({ owner, compact = false, onClick }: { owner: boolean; compact?: boolean; onClick?: () => void }) {
  return <nav className={`navigation${compact ? ' navigation--compact' : ''}`} aria-label="管理导航">
    {nav.map(group => <section key={group.title} aria-label={group.title}>
      {!compact && <div className="nav-section">{group.title}</div>}
      {group.items.filter(item => !item.ownerOnly || owner).map(item => {
        const link = <NavLink key={item.path} to={item.path} end={item.path === '/'} onClick={onClick}
          aria-label={compact ? item.label : undefined}>
          <Icon name={item.icon} />{!compact && <span>{item.label}</span>}
        </NavLink>;
        return compact ? <Tooltip key={item.path} title={item.label} placement="right" trigger={['hover', 'focus']}>{link}</Tooltip> : link;
      })}
    </section>)}
  </nav>;
}

function Shell({ user, onLogout }: { user: Operator; onLogout: () => void }) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const currentPage = pages.find(page => page.path === pathname)?.label ?? '页面不存在';
  useEffect(() => { document.title = `${currentPage} | SnapBox`; }, [currentPage]);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(readSidebarPreference);
  const [busy, setBusy] = useState(false);
  const sidebarAction = collapsed ? '展开侧边栏' : '收起侧边栏';
  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    // 浏览器禁止存储时仍然可以切换当前侧栏。
    try { window.localStorage.setItem(sidebarPreferenceKey, String(next)); } catch { /* 忽略存储限制。 */ }
  }
  async function logout() {
    if (busy) return;
    setBusy(true);
    try {
      await request('/auth/logout', { body: {} });
      onLogout(); navigate('/login', { replace: true });
    } catch (e) {
      // 会话过期已由登录页提示；不重复提示同一个错误。
      if (!(e instanceof ApiError && e.status === 401)) {
        void message.error({ key: 'admin-session', content: statusText(e), duration: 4 });
      }
    } finally { setBusy(false); }
  }
  return <div className={`console-shell${collapsed ? ' console-shell--collapsed' : ''}`}>
    <a className="skip-link" href="#main-content">跳到内容</a>
    <aside id="desktop-sidebar" className="sidebar">
      <Link to="/" className="sidebar-brand" aria-label="SnapBox 总览"><Brand markOnly={collapsed} /></Link>
      <Navigation owner={user.role === 'OWNER'} compact={collapsed} />
    </aside>
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-start">
          <Tooltip title={sidebarAction} trigger={['hover', 'focus']}>
            <Button className="sidebar-toggle" type="text" icon={<Icon name={collapsed ? 'sidebar-expand' : 'sidebar-collapse'} />}
              aria-label={sidebarAction} aria-controls="desktop-sidebar" aria-expanded={!collapsed} onClick={toggleSidebar} />
          </Tooltip>
          <Button className="mobile-menu" type="text" icon={<Icon name="menu" />} aria-label="打开导航"
            aria-expanded={drawer} onClick={() => setDrawer(true)} />
          <nav className="topbar-location" aria-label="当前位置">
            <span className="topbar-root">管理台</span><Icon name="chevron-right" /><span id="active-page" aria-current="page">{currentPage}</span>
          </nav>
        </div>
        <div className="topbar-account">
          <Avatar className="operator-icon" shape="square" size={34} icon={<Icon name="user" />} aria-hidden="true" />
          <div className="operator-meta">
            <span className="operator-name" title={user.username}>{user.username}</span>
            <span className="operator-role">{user.role === 'OWNER' ? '管理者' : '只读'}</span>
          </div>
          <Button type="text" className="signout" aria-label="退出登录" title="退出登录" icon={<Icon name="signout" />}
            loading={busy} onClick={logout}><span>退出</span></Button>
        </div>
      </div>
    </header>
    <Drawer title={<Brand />} placement="left" width="min(264px, 88vw)" open={drawer} onClose={() => setDrawer(false)}
      styles={{ body: { padding: 10 } }}>
      <Navigation owner={user.role === 'OWNER'} onClick={() => setDrawer(false)} />
    </Drawer>
    <main id="main-content" className="main-content" aria-labelledby="active-page" tabIndex={-1}>
      <Suspense fallback={<div className="result-loading"><Spin aria-label="正在打开页面" /></div>}><Outlet /></Suspense>
    </main>
  </div>;
}

// 以收纳抽屉表现产品用途，保持为纯矢量，不增加图片资源。
function StorageIllustration() {
  return <svg className="login-illustration" viewBox="0 0 240 224" aria-hidden="true" fill="none">
    <path d="M25 51 60 26h152L178 51z" fill="#4f6190" stroke="#9cadd6" />
    <path d="M178 51 212 26v144l-34 27z" fill="#2c3c63" stroke="#8b9cc7" />
    <rect x="25" y="51" width="153" height="146" rx="4" fill="#263555" stroke="#a1b1d6" />
    <rect x="35" y="62" width="133" height="36" rx="3" fill="#e4eaff" />
    <rect x="35" y="106" width="133" height="36" rx="3" fill="#b4c1ed" />
    <rect x="35" y="150" width="133" height="36" rx="3" fill="#8296d1" />
    <path d="M87 80h59m-59 44h59m-59 44h59" stroke="#43577f" strokeWidth="2" strokeLinecap="round" />
    <g stroke="#253557" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M53 75h18m-18 5h14m-14 5h9" />
      <rect x="53" y="117" width="18" height="14" rx="2" />
      <path d="m55 129 5-5 3 3 3-4 3 4m-16 41h2l2-4 3 8 3-10 3 8 3-2h2" />
    </g>
  </svg>;
}
