import type { Diagnostic } from '@design-ai/design-schema';

/** Keep filesystem paths and technical diagnostics out of the notification summary. */
export function fileErrorSummary(error: Diagnostic | undefined): string {
  if (!error) return '请稍后重试。';
  if (error.code === 'invalid_json')
    return '文件内容不是有效的 JSON，请检查后重试。';
  if (
    error.code === 'file_read_error' ||
    error.code === 'file_write_error' ||
    error.code === 'save_failed'
  ) {
    if (/\bENOSPC:/.test(error.message))
      return '磁盘空间不足，请释放空间后重试。';
    if (/\bENOENT:/.test(error.message)) {
      return '在原位置找不到文件，请检查文件位置或磁盘连接。';
    }
    if (/\b(EACCES|EPERM):/.test(error.message)) {
      return '无法访问该文件，请检查文件权限后重试。';
    }
    if (/\bEEXIST:/.test(error.message))
      return '该文件名已被使用，请换一个名称。';
    if (/\bE[A-Z]+:/.test(error.message))
      return '请检查文件位置和访问权限后重试。';
  }
  return error.message.replace(
    /^(删除设计稿失败|重命名设计稿失败|保存设计稿失败|无法写入设计稿文件)：/,
    '',
  );
}
