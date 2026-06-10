import qdrant_client
from qdrant_client.http import models as qdrant_models
from langchain_openai import OpenAIEmbeddings
from langchain_qdrant import QdrantVectorStore
from app.config import settings

# Initialize embeddings (keeping the text-embedding-3-large model from the original codebase)
embedding_model = OpenAIEmbeddings(
    model="text-embedding-3-large",
    openai_api_key=settings.OPENAI_API_KEY
)

# Connect to Qdrant client
# In production, this client handles communication with the Qdrant service
client = qdrant_client.QdrantClient(
    url=settings.QDRANT_URL
)

def ensure_collection_exists(collection_name: str = settings.QDRANT_COLLECTION):
    """
    Checks if the Qdrant collection exists. If not, it creates it with
    the correct vector dimension matching OpenAI text-embedding-3-large (3072).
    """
    try:
        client.get_collection(collection_name=collection_name)
        print(f"Collection '{collection_name}' already exists.")
    except Exception:
        print(f"Collection '{collection_name}' not found. Creating collection...")
        # Create Qdrant collection with 3072 dimensions for text-embedding-3-large
        client.create_collection(
            collection_name=collection_name,
            vectors_config=qdrant_models.VectorParams(
                size=3072,
                distance=qdrant_models.Distance.COSINE
            )
        )
        print(f"Collection '{collection_name}' created successfully.")

# Run initialization check
try:
    ensure_collection_exists(settings.QDRANT_COLLECTION)
except Exception as e:
    print(f"Warning: Could not connect to Qdrant at {settings.QDRANT_URL} to verify collection: {e}")

# Wrap qdrant connection into LangChain's QdrantVectorStore
vector_db = QdrantVectorStore(
    client=client,
    collection_name=settings.QDRANT_COLLECTION,
    embedding=embedding_model
)
