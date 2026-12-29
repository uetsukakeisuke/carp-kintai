/** Shared policy constants and payload shape. Never store any raw face descriptor server-side. */
export const PHOTO_NOTICE = 'punch-photo-v1';
export const PHOTO_DAYS = 60;
export const PHOTO_MAX_BYTES = 128 * 1024;
export type PunchPhotoInput = { jpeg: string; source: 'camera' | 'file'; notice: typeof PHOTO_NOTICE };
export type FacePunchResult = { r: string; dist?: number; photo?: PunchPhotoInput };
export const PHOTO_NOTICE_TEXT = '本人確認のため、照合した顔写真を会社のサーバーに60日間保存します。閲覧は管理者のみに限定します。顔写真を保存しない方法でも打刻できます。';
