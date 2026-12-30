import type { RequestHandler } from 'express';

// O-09: 허용하지 않은 주소에는 허용 헤더만 빼고, 403 거부는 쿠키를 쓰는 인증 라우트가 맡는다.
export function cors(frontendOrigin: string): RequestHandler {
  return (req, res, next) => {
    const isPreflight = req.method === 'OPTIONS';
    res.vary('Origin');
    if (req.headers.origin === frontendOrigin) {
      res.set('Access-Control-Allow-Origin', frontendOrigin);
      res.set('Access-Control-Allow-Credentials', 'true');
      if (isPreflight) {
        res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
        res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      }
    }
    if (isPreflight) {
      res.status(204).end();
      return;
    }
    next();
  };
}
