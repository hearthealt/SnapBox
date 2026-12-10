import React from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntApp, ConfigProvider, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { BrowserRouter } from 'react-router-dom';
import { ConsoleApp } from './app';
import 'antd/dist/reset.css';
import './styles.css';

dayjs.locale('zh-cn');

const theme: ThemeConfig = {
  token: {
    colorPrimary: '#4153b7', colorInfo: '#4153b7', colorSuccess: '#237453',
    colorWarning: '#a15b20', colorError: '#ab3e35', colorText: '#243047',
    colorTextSecondary: '#546177', colorBorder: '#d4dce8', colorBgLayout: '#f4f6fa',
    controlHeight: 36, borderRadius: 7, fontSize: 14,
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Noto Sans CJK SC", system-ui, sans-serif',
  },
  components: {
    Table: { headerBg: '#f0f3f9', headerColor: '#475572', rowHoverBg: '#f6f8fc', borderColor: '#e6ebf3',
      headerBorderRadius: 0, cellPaddingBlockMD: 10, cellPaddingInlineMD: 16 },
    Button: { primaryShadow: 'none', defaultShadow: 'none', fontWeight: 600 },
    Segmented: { trackBg: '#e8edf6', itemSelectedColor: '#35459e' },
  },
};

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN} theme={theme}>
      <AntApp component={false} message={{ maxCount: 3 }}>
        <BrowserRouter><ConsoleApp /></BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
