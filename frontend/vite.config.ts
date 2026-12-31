import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // O-02
  if (!loadEnv(mode, import.meta.dirname).VITE_API_BASE_URL) {
    throw new Error('VITE_API_BASE_URL이 없습니다. .env.example을 .env로 복사해 값을 채우세요.');
  }
  // 백엔드의 FRONTEND_ORIGIN과 같아야 하므로 다른 포트로 넘어가지 않는다 (O-09)
  return { plugins: [react()], server: { port: 5173, strictPort: true } };
});
