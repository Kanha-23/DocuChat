import os
import shutil
from fastapi import FastAPI, UploadFile, File, Query, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from redis import Redis
from rq import Queue
from rq.job import Job

from app.config import settings
from app.schemas import ChatRequest, ChatResponse, JobStatusResponse
from app.tasks import process_query, process_pdf_upload

app = FastAPI(title="DocTalk RAG Service", description="Production RAG with Redis Worker Queue")

# Initialize Redis connection
redis_conn = Redis(
    host=settings.REDIS_HOST,
    port=settings.REDIS_PORT
)

# Initialize RQ Queue
queue = Queue("default", connection=redis_conn)

# Mount static folder for serving frontend
# We check if static directory exists; if not, we'll create it later but mount it now.
os.makedirs("static", exist_ok=True)
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
def root():
    """
    Serves the main frontend page index.html.
    """
    index_path = os.path.join("static", "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"status": "FastAPI Server is running. Frontend static/index.html is not created yet."}


@app.post("/api/upload")
def upload_file(file: UploadFile = File(...)):
    """
    Accepts a PDF document, saves it to the temporary uploads folder,
    and enqueues an ingestion job for background processing by the workers.
    """
    if not file.filename.endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    # Generate a unique path in the uploads directory
    temp_file_path = os.path.join(settings.UPLOAD_DIR, file.filename)
    
    # Save the file to disk
    try:
        with open(temp_file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save file: {str(e)}")

    # Enqueue the background indexing job
    job = queue.enqueue(
        process_pdf_upload,
        args=(temp_file_path,),
        job_timeout="10m" # PDF processing can take longer for large books
    )

    return {
        "status": "queued",
        "job_id": job.id,
        "filename": file.filename
    }


@app.post("/api/chat", response_model=ChatResponse)
def chat(request: ChatRequest):
    """
    Enqueues a RAG prompt completion job to the task queue.
    """
    if not request.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty.")

    job = queue.enqueue(process_query, request.query)

    return ChatResponse(
        status="queued",
        job_id=job.id
    )


@app.get("/job-status")
def get_result_legacy(job_id: str = Query(..., description="Job ID")):
    """
    Matches the original endpoint route from the 'rag_queue' codebase:
    GET /job-status?job_id=...
    """
    try:
        job = Job.fetch(job_id, connection=redis_conn)
        return {"result": job.result}
    except Exception as e:
        return {"result": None, "error": f"Job fetch failed: {str(e)}"}


@app.get("/api/jobs/{job_id}", response_model=JobStatusResponse)
def get_job_status(job_id: str):
    """
    Richer API endpoint to check detailed progress and state of any background job.
    """
    try:
        job = Job.fetch(job_id, connection=redis_conn)
        status = job.get_status()
        
        return JobStatusResponse(
            job_id=job_id,
            status=status,
            result=job.result if status == "finished" else None,
            error=str(job.exc_info) if status == "failed" else None
        )
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Job {job_id} not found: {str(e)}")


@app.get("/api/system-status")
def system_status():
    """
    Checks connection statuses for Redis and Qdrant, counts active workers,
    and returns task statistics to visualize multi-worker capabilities.
    """
    redis_ok = False
    try:
        redis_conn.ping()
        redis_ok = True
    except Exception:
        pass

    qdrant_ok = False
    try:
        from app.database import client as q_client
        q_client.get_collections()
        qdrant_ok = True
    except Exception:
        pass

    workers_info = []
    queue_stats = {
        "queued_jobs": 0,
        "started_jobs": 0,
        "finished_jobs": 0,
        "failed_jobs": 0
    }

    if redis_ok:
        try:
            from rq import Worker
            from rq.registry import StartedJobRegistry, FinishedJobRegistry, FailedJobRegistry
            
            # Inspect active workers
            all_workers = Worker.all(connection=redis_conn)
            for w in all_workers:
                workers_info.append({
                    "name": w.name,
                    "state": w.state,
                    "current_job_id": w.current_job_id,
                    "queues": w.queue_names
                })
            
            # Query queue metrics
            queue_stats["queued_jobs"] = len(queue)
            
            started = StartedJobRegistry("default", connection=redis_conn)
            queue_stats["started_jobs"] = len(started)
            
            finished = FinishedJobRegistry("default", connection=redis_conn)
            queue_stats["finished_jobs"] = len(finished)
            
            failed = FailedJobRegistry("default", connection=redis_conn)
            queue_stats["failed_jobs"] = len(failed)
            
        except Exception as e:
            print("Error gathering queue stats:", e)

    return {
        "redis_connected": redis_ok,
        "qdrant_connected": qdrant_ok,
        "workers": workers_info,
        "queue_stats": queue_stats
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
