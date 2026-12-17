import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createProductionRuntime } from '../langgraph/jobs/runtime.js';
import { createJobSchema, resumeJobSchema } from '../langgraph/jobs/schemas.js';
import {
  cancelJob,
  createJob,
  getJob,
  resumeJob,
  type JobRuntime,
} from '../langgraph/jobs/service.js';

const uuidSchema = z.string().uuid();

/**
 * Long jobs over many documents. Same sign-in, key and free-tier rules as
 * chat; `runtime` is injectable so tests can use fake models.
 */
export function createJobsRouter(runtime: () => JobRuntime = createProductionRuntime): Router {
  const router = Router();
  router.use(requireAuth);

  const idOf = (req: Request, res: Response): string | null => {
    const parsed = uuidSchema.safeParse(req.params.id);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid job ID' });
      return null;
    }
    return parsed.data;
  };

  router.post('/', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const parsed = createJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid job request', details: parsed.error.flatten().fieldErrors });
      return;
    }
    const job = await createJob({
      runtime: runtime(),
      userId: authReq.user.userId,
      request: parsed.data,
      sessionKeys: authReq.sessionKeys,
    });
    res.status(201).json({ job });
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const id = idOf(req, res);
    if (!id) {
      return;
    }
    res.json({ job: await getJob(authReq.user.userId, id) });
  });

  router.post('/:id/resume', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const id = idOf(req, res);
    if (!id) {
      return;
    }
    const parsed = resumeJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid resume request', details: parsed.error.flatten().fieldErrors });
      return;
    }
    const job = await resumeJob({
      runtime: runtime(),
      userId: authReq.user.userId,
      jobId: id,
      request: parsed.data,
      sessionKeys: authReq.sessionKeys,
    });
    res.status(202).json({ job });
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const id = idOf(req, res);
    if (!id) {
      return;
    }
    await cancelJob(runtime(), authReq.user.userId, id);
    res.json({ cancelled: true });
  });

  return router;
}

export const jobsRouter = createJobsRouter();
