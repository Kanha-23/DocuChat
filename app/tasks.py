import os
from openai import OpenAI
from langchain_community.document_loaders import PyPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from app.database import vector_db
from app.config import settings

# Initialize OpenAI client
openai_client = OpenAI(api_key=settings.OPENAI_API_KEY)


def process_pdf_upload(file_path: str):
    """
    Parses a PDF file from the local file system, splits it into chunks,
    generates embeddings, and indexes them in Qdrant.
    """
    print(f"[{os.getpid()}] Starting PDF ingestion for: {file_path}")
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"PDF file not found at {file_path}")

    # 1. Load the PDF using LangChain's PyPDFLoader
    loader = PyPDFLoader(file_path)
    documents = loader.load()

    if not documents:
        raise ValueError("Failed to load PDF: No pages found or document is empty.")

    # 2. Split into manageable text chunks
    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=200
    )
    splits = text_splitter.split_documents(documents)

    # 3. Enrich chunk metadata for user-facing transparency in the frontend
    for doc in splits:
        # PyPDFLoader indexes pages starting from 0, let's make it 1-based page label
        page_num = doc.metadata.get("page", 0)
        doc.metadata["page_label"] = str(page_num + 1)
        # Simplify source path to the filename
        source_path = doc.metadata.get("source", "")
        doc.metadata["source"] = os.path.basename(source_path)

    print(f"[{os.getpid()}] Extracted {len(documents)} pages, split into {len(splits)} chunks.")

    # 4. Insert chunks and generate embeddings into Qdrant
    vector_db.add_documents(splits)
    print(f"[{os.getpid()}] Successfully stored splits in Qdrant database.")

    # Clean up file after ingestion to keep storage tidy (optional, but good practice)
    try:
        os.remove(file_path)
    except Exception as e:
        print(f"Failed to delete temporary file {file_path}: {e}")

    return {
        "filename": os.path.basename(file_path),
        "chunks": len(splits),
        "pages": len(documents),
        "status": "success"
    }


# this is the processor function which takes the query and store it into redis queue and then process it in the background and return the response to the user once the processing is done.
def process_query(query: str):
    print("Searching Chunks for query:", query)
    
    # Perform similarity search in Qdrant
    search_results = vector_db.similarity_search(query=query)
    
    # Format similarity search results as context
    context = "\n\n\n".join([
        f"Page Content: {result.page_content}\nPage Number: {result.metadata['page_label']}\nFile Location: {result.metadata['source']}"
        for result in search_results
    ])

    SYSTEM_PROMPT = f"""
    Yor are a helpful AI Assistant who answers user query based on the available
    context retrieved from the PDF file along with page_contents and page number.

    You should only ans the user based on the following context and navigate the
    user to open the right page number to know more.

    Context:
    {context}
    """

    # Model was configured as 'gpt-5' in the original codebase.
    # To keep it production-ready and functional out-of-the-box, we use the config setting (defaulting to gpt-4o-mini).
    # You can change settings.OPENAI_MODEL inside the .env file to your preferred model.
    print(f"Requesting OpenAI completion using model: {settings.OPENAI_MODEL}")
    response = openai_client.chat.completions.create(
        model=settings.OPENAI_MODEL,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": query}
        ]
    )
    
    answer = response.choices[0].message.content
    print("Answer: ", answer)
    return answer
