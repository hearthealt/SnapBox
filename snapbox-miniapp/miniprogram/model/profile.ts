/** 头像只接受微信原生选择器返回的临时文件，不读取外部图片地址。 */
export function localAvatar(file: unknown): string | undefined {
  if (typeof file === 'string' && file.length <= 2048 && /^(?:wxfile:\/\/|https?:\/\/tmp\/)[^\s]+$/.test(file)) return file;
}

export function nicknameError(nickname: string): string {
  return Array.from(nickname.trim()).length > 32 ? '昵称最多 32 个字符' : '';
}
