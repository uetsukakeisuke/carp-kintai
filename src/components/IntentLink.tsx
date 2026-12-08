'use client';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps } from 'react';

/**
 * 画面の中のリンク。見えただけでは先読みせず、指が触れた・マウスが乗ったときに先読みする。
 * （保存のたびに、画面中のリンクを全部読み直してサーバーが混むのを防ぐ。押すまでの間に読み始めるので遅くはならない）
 */
export default function IntentLink({ href, onMouseEnter, onTouchStart, onFocus, prefetch, ...rest }: ComponentProps<typeof NextLink>) {
  const router = useRouter();
  const go = () => { if (typeof href === 'string') { try { router.prefetch(href); } catch { /* 先読みできなくても移動はできる */ } } };
  return (
    <NextLink
      href={href}
      prefetch={prefetch ?? false}
      onMouseEnter={(e) => { go(); onMouseEnter?.(e); }}
      onTouchStart={(e) => { go(); onTouchStart?.(e); }}
      onFocus={(e) => { go(); onFocus?.(e); }}
      {...rest}
    />
  );
}
