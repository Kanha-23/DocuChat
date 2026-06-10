import sys
from redis import Redis
from rq import SimpleWorker, Queue
from app.config import settings

# Preload embedding model and database collection checks
# so that the worker doesn't experience import lag during task processing.
try:
    from app.database import ensure_collection_exists
    ensure_collection_exists()
except Exception as e:
    print(f"Warning: Worker failed to pre-verify Qdrant collection on start: {e}")

# List of queues to listen to
queues = ["default"]

# Establish connection to Redis
redis_conn = Redis(
    host=settings.REDIS_HOST,
    port=settings.REDIS_PORT
)

def main():
    print(f"=================================================")
    print(f" Starting DocTalk RQ Worker Process")
    print(f" Target Redis: {settings.REDIS_HOST}:{settings.REDIS_PORT}")
    print(f" Queues: {', '.join(queues)}")
    print(f"=================================================")
    
    worker = SimpleWorker(queues, connection=redis_conn)
    worker.work()

if __name__ == "__main__":
    main()
