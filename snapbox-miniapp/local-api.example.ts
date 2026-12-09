// 复制到 miniprogram/config/local-api.ts；只影响开发版。
// httpsOrigin 填线上 HTTPS 源站，不加 /api/v1；留空时才使用 lanOrigin。
// lanOrigin 填可信局域网的 IP 和端口，例如 http://192.168.1.100:8080；两项留空时模拟器走本机。
export const localApi = { httpsOrigin: '', lanOrigin: '' };
