import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import {
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { sendRouteError } from '../lib/errors.js';
import {
  mintDeepgramStreamingToken,
  transcribeWithDeepgram,
} from '../services/stt.js';

export const sttRouter = Router();

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max audio clip
});

sttRouter.post('/token', requireAuth, async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  try {
    const tokenResponse = await mintDeepgramStreamingToken(
      authReq.user.userId,
      authReq.sessionKeys
    );
    res.json(tokenResponse);
  } catch (err) {
    sendRouteError(res, err, 'Unable to initialize voice stream');
  }
});

sttRouter.post(
  '/transcribe',
  requireAuth,
  audioUpload.single('audio'),
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const file = req.file;

    if (!file || file.buffer.length === 0) {
      res.status(400).json({ error: 'Audio recording is required' });
      return;
    }

    try {
      const result = await transcribeWithDeepgram(
        authReq.user.userId,
        file.buffer,
        file.mimetype || 'audio/webm',
        authReq.sessionKeys
      );

      res.json({
        transcript: result.transcript,
        provider: 'deepgram' as const,
        durationSeconds: result.durationSeconds,
      });
    } catch (err) {
      sendRouteError(res, err, 'Speech transcription failed');
    }
  }
);
