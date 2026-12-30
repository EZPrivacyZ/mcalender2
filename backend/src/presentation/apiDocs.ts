import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

const specPath = fileURLToPath(new URL('../../swagger.yaml', import.meta.url));

// O-20: 개발 환경에서만 등록한다. 명세는 파일 하나를 그대로 읽는다
export function createApiDocsRouter(): Router {
  const router = Router();
  router.get('/swagger.yaml', (_req, res) => res.sendFile(specPath));
  router.use(swaggerUi.serve, swaggerUi.setup(undefined, { swaggerOptions: { url: '/api-docs/swagger.yaml' } }));
  return router;
}
