'use client';
import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * 画面の中のリンク。実際に移動するまで動的画面を先読みしない。
 * マウスが日付表を横切るだけで多数の DB リクエストが発生するのを防ぐ。
 */
export default function IntentLink({ href, onMouseEnter, onTouchStart, onFocus, prefetch, ...rest }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink
      href={href}
      prefetch={prefetch ?? false}
      onMouseEnter={(e) => { onMouseEnter?.(e); }}
      onTouchStart={(e) => { onTouchStart?.(e); }}
      onFocus={(e) => { onFocus?.(e); }}
      {...rest}
    />
  );
}
