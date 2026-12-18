import 'dotenv/config';
import path from 'node:path';
import express, {type Request, type Response} from 'express';
import bridgeSetupHandler from './api/bridge/setup.ts';
import bridgeStatusHandler from './api/bridge/status.ts';
import ordersHandler from './api/orders.ts';
import clearOrdersHandler from './api/orders/clear.ts';
import importPdfHandler from './api/orders/import-pdf.ts';
import orderPdfHandler from './api/orders/pdf.ts';
import singleOrderHandler from './api/orders/[id].ts';
import orderStatusHandler from './api/orders/[id]/status.ts';
import receiptHandler from './api/receipt.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.raw({type: ['application/pdf', 'multipart/form-data'], limit: '8mb'}));
  app.use(express.json({limit: '8mb'}));

  app.all('/api/bridge/status', (req: Request, res: Response) => {
    bridgeStatusHandler(req, res);
  });

  app.all('/api/bridge/setup', (req: Request, res: Response) => {
    void bridgeSetupHandler(req, res);
  });

  app.all('/api/orders/import-pdf', (req: Request, res: Response) => {
    void importPdfHandler(req, res);
  });

  app.all('/api/orders/pdf', (req: Request, res: Response) => {
    void orderPdfHandler(req, res);
  });

  app.all('/api/orders/clear', (req: Request, res: Response) => {
    void clearOrdersHandler(req, res);
  });

  app.all('/api/orders/:id/status', (req: Request, res: Response) => {
    const reqWithQuery = req as Request & {
      query: Record<string, string | string[] | undefined>;
    };
    reqWithQuery.query = {...reqWithQuery.query, id: req.params.id};
    void orderStatusHandler(reqWithQuery, res);
  });

  app.all('/api/orders/:id', (req: Request, res: Response) => {
    const reqWithQuery = req as Request & {
      query: Record<string, string | string[] | undefined>;
    };
    reqWithQuery.query = {...reqWithQuery.query, id: req.params.id};
    void singleOrderHandler(reqWithQuery, res);
  });

  app.all('/api/orders', (req: Request, res: Response) => {
    void ordersHandler(req, res);
  });

  app.all('/api/receipt', (req: Request, res: Response) => {
    void receiptHandler(req, res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GEAR PRO STORE local dev server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
