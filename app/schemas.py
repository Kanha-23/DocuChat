from pydantic import BaseModel
from typing import Optional, List, Any

class ChatRequest(BaseModel):
    query: str

class ChatResponse(BaseModel):
    status: str
    job_id: str

class JobStatusResponse(BaseModel):
    job_id: str
    status: str
    result: Optional[Any] = None
    error: Optional[str] = None

class WorkerInfo(BaseModel):
    name: str
    state: str
    current_job_id: Optional[str] = None
    queues: List[str]

class QueueStats(BaseModel):
    queued_jobs: int
    started_jobs: int
    finished_jobs: int
    failed_jobs: int

class SystemStatusResponse(BaseModel):
    redis_connected: bool
    qdrant_connected: bool
    workers: List[WorkerInfo]
    queue_stats: QueueStats
