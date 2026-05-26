// GET /api/task/:id — 查询异步任务状态（图像/视频通用）
import { DS_BASE, authHeaders, withCors } from '../_lib.js';

export const config = { maxDuration: 30 };

export default withCors(async function handler(req, res) {
  const { id } = req.query;
  if (!id) {
    res.status(400).json({ error: 'task id required' });
    return;
  }
  const r = await fetch(`${DS_BASE}/api/v1/tasks/${id}`, { headers: authHeaders() });
  const data = await r.json();
  res.status(r.status).json(data);
});
