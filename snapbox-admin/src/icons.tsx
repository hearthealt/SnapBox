import {
  AppstoreOutlined, AudioOutlined, AuditOutlined, BellOutlined, DashboardOutlined, DatabaseOutlined, ExpandOutlined, FileTextOutlined, HddOutlined, InboxOutlined,
  KeyOutlined, LineChartOutlined, LogoutOutlined, MenuFoldOutlined, MenuOutlined, MenuUnfoldOutlined,
  PictureOutlined, ReloadOutlined, RightOutlined, ScanOutlined, SearchOutlined, SettingOutlined, StarFilled, TeamOutlined, UserOutlined,
} from '@ant-design/icons';

const icons = {
  overview: AppstoreOutlined, users: TeamOutlined, storage: InboxOutlined, operations: DashboardOutlined, records: FileTextOutlined,
  settings: SettingOutlined, audit: AuditOutlined, 'chevron-right': RightOutlined, user: UserOutlined,
  image: PictureOutlined, trend: LineChartOutlined, bell: BellOutlined, disk: HddOutlined, key: KeyOutlined,
  voice: AudioOutlined, database: DatabaseOutlined, scan: ScanOutlined, expand: ExpandOutlined, star: StarFilled,
  refresh: ReloadOutlined, menu: MenuOutlined, 'sidebar-collapse': MenuFoldOutlined, 'sidebar-expand': MenuUnfoldOutlined,
  signout: LogoutOutlined, search: SearchOutlined,
};
export type IconName = keyof typeof icons;
export function Icon({ name }: { name: IconName }) {
  const Glyph = icons[name];
  return <Glyph aria-hidden="true" className="icon" />;
}

export function Brand({ large = false, markOnly = false }: { large?: boolean; markOnly?: boolean }) {
  return <span className={`brand${large ? ' brand--large' : ''}`}>
    <svg aria-hidden="true" className="brand-mark" viewBox="0 0 32 32" fill="none">
      <rect width="32" height="32" rx="7" fill="currentColor"/>
      <path d="M8 13h16v12H8zM7 7h18v6H7z" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round"/>
      <path d="M13 17h6" stroke="#fff" strokeWidth="1.6" strokeLinecap="round"/>
    </svg>{!markOnly && <span>SnapBox</span>}
  </span>;
}
