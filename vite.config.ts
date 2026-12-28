/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  // .local/ 保存历史迁移克隆；它们不是本项目源码，不能计入测试结果。
  test: { include: ['src/**/*.test.{ts,tsx}'] }
});
