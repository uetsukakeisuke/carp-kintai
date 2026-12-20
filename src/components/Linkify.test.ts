import { describe, it, expect } from 'vitest';
import { linkLabel } from './Linkify';
describe('リンクの名前', () => {
  it('よく使うサイト', () => {
    expect(linkLabel('https://drive.google.com/drive/folders/abc')).toBe('📁 Googleドライブのフォルダ');
    expect(linkLabel('https://docs.google.com/spreadsheets/d/x/edit')).toBe('📊 Googleスプレッドシート');
    expect(linkLabel('https://chatgpt.com/share/6b22')).toBe('💬 ChatGPTの会話');
    expect(linkLabel('https://example.com/a/b')).toBe('🔗 example.com/a/b');
  });
});
