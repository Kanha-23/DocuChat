document.addEventListener('DOMContentLoaded', () => {
    // DOM Elements
    const redisIndicator = document.getElementById('redis-indicator');
    const redisStatusText = document.getElementById('redis-status');
    const qdrantIndicator = document.getElementById('qdrant-indicator');
    const qdrantStatusText = document.getElementById('qdrant-status');
    const workersCountBadge = document.getElementById('workers-count-badge');
    
    const dropzone = document.getElementById('upload-dropzone');
    const fileInput = document.getElementById('file-input');
    const browseBtn = document.getElementById('browse-btn');
    const documentList = document.getElementById('document-list');
    const libraryEmpty = document.getElementById('library-empty');
    
    const chatForm = document.getElementById('chat-form');
    const queryInput = document.getElementById('query-input');
    const sendBtn = document.getElementById('send-btn');
    const chatHistory = document.getElementById('chat-history');
    const activeDocInfo = document.getElementById('active-document-info');
    
    const metricQueued = document.getElementById('metric-queued');
    const metricStarted = document.getElementById('metric-started');
    const metricFinished = document.getElementById('metric-finished');
    const metricFailed = document.getElementById('metric-failed');
    
    const workersList = document.getElementById('workers-list');
    const workersEmpty = document.getElementById('workers-empty');

    // State
    let activeJobPolls = {}; // Keeps track of running job ID intervals
    let activeDocuments = []; // Documents indexed
    let isServicesReady = false;

    // --- Core Polling and System Monitor ---
    
    async function checkSystemStatus() {
        try {
            const response = await fetch('/api/system-status');
            if (!response.ok) throw new Error('API server returned error');
            const data = await response.json();
            
            // Update Redis Indicator
            if (data.redis_connected) {
                redisIndicator.className = 'indicator connected';
                redisStatusText.innerText = 'Connected';
            } else {
                redisIndicator.className = 'indicator disconnected';
                redisStatusText.innerText = 'Offline';
            }
            
            // Update Qdrant Indicator
            if (data.qdrant_connected) {
                qdrantIndicator.className = 'indicator connected';
                qdrantStatusText.innerText = 'Connected';
            } else {
                qdrantIndicator.className = 'indicator disconnected';
                qdrantStatusText.innerText = 'Offline';
            }
            
            isServicesReady = data.redis_connected && data.qdrant_connected;
            
            // Update Worker Count Badge
            const workerCount = data.workers ? data.workers.length : 0;
            workersCountBadge.innerText = workerCount;
            
            // Update Metric Cards
            metricQueued.innerText = data.queue_stats.queued_jobs;
            metricStarted.innerText = data.queue_stats.started_jobs;
            metricFinished.innerText = data.queue_stats.finished_jobs;
            metricFailed.innerText = data.queue_stats.failed_jobs;
            
            // Render Worker cards
            renderWorkersList(data.workers);
            
            // Enable upload and chat if services are online and a document is ready
            updateControlsState();
            
        } catch (error) {
            console.error('Failed to query system status:', error);
            redisIndicator.className = 'indicator disconnected';
            redisStatusText.innerText = 'Error';
            qdrantIndicator.className = 'indicator disconnected';
            qdrantStatusText.innerText = 'Error';
            isServicesReady = false;
            updateControlsState();
        }
    }

    function renderWorkersList(workers) {
        if (!workers || workers.length === 0) {
            workersEmpty.style.display = 'block';
            // Clear current cards other than the code snippet message
            const currentCards = workersList.querySelectorAll('.worker-card');
            currentCards.forEach(card => card.remove());
            return;
        }
        
        workersEmpty.style.display = 'none';
        
        // Build worker names map for quick updating
        const existingCards = {};
        workersList.querySelectorAll('.worker-card').forEach(card => {
            existingCards[card.dataset.name] = card;
        });
        
        workers.forEach(w => {
            const stateClass = w.state === 'busy' ? 'worker-state busy' : 'worker-state idle';
            const stateLabel = w.state === 'busy' ? 'Busy' : 'Idle';
            const jobDisplay = w.state === 'busy' && w.current_job_id 
                ? `Job ID: ${w.current_job_id}` 
                : 'Waiting for jobs...';
                
            if (existingCards[w.name]) {
                // Update existing card to avoid page flashes
                const card = existingCards[w.name];
                card.querySelector('.worker-state').className = stateClass;
                card.querySelector('.worker-state').innerText = stateLabel;
                card.querySelector('.worker-job').innerText = jobDisplay;
                delete existingCards[w.name]; // Mark as updated
            } else {
                // Create new card
                const workerCard = document.createElement('div');
                workerCard.className = 'worker-card';
                workerCard.dataset.name = w.name;
                workerCard.innerHTML = `
                    <div class="worker-header">
                        <span class="worker-name" title="${w.name}">⚙️ ${w.name.split('.')[0]}</span>
                        <span class="${stateClass}">${stateLabel}</span>
                    </div>
                    <div class="worker-job">${jobDisplay}</div>
                `;
                workersList.appendChild(workerCard);
            }
        });
        
        // Remove workers that went offline
        Object.values(existingCards).forEach(card => card.remove());
    }

    function updateControlsState() {
        const hasIndexedDocs = activeDocuments.some(doc => doc.status === 'finished');
        
        if (isServicesReady && hasIndexedDocs) {
            queryInput.removeAttribute('disabled');
            queryInput.placeholder = "Ask a question about the uploaded document...";
            sendBtn.removeAttribute('disabled');
            activeDocInfo.innerText = "RAG database is armed and ready";
            activeDocInfo.style.color = "var(--color-success)";
        } else {
            queryInput.setAttribute('disabled', 'true');
            sendBtn.setAttribute('disabled', 'true');
            
            if (!isServicesReady) {
                queryInput.placeholder = "Redis Queue or Qdrant DB is offline...";
                activeDocInfo.innerText = "Services offline - Check cluster monitor";
                activeDocInfo.style.color = "var(--color-danger)";
            } else {
                queryInput.placeholder = "Upload a PDF document first to enable RAG...";
                activeDocInfo.innerText = "No documents indexed - Upload a PDF";
                activeDocInfo.style.color = "var(--text-secondary)";
            }
        }
    }

    // --- Document Upload Handlers ---

    // Direct click trigger
    browseBtn.addEventListener('click', () => fileInput.click());
    
    fileInput.addEventListener('change', () => {
        if (fileInput.files.length > 0) {
            handleFileUpload(fileInput.files[0]);
        }
    });

    // Drag and drop events
    ['dragenter', 'dragover'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            dropzone.classList.add('dragover');
        }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
        dropzone.addEventListener(eventName, (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
        }, false);
    });

    dropzone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handleFileUpload(files[0]);
        }
    });

    async function handleFileUpload(file) {
        if (!file.name.endsWith('.pdf')) {
            alert('Please upload a PDF document.');
            return;
        }

        libraryEmpty.style.display = 'none';

        // 1. Create a placeholder document item in the UI
        const docId = 'doc-' + Date.now();
        const docItem = document.createElement('div');
        docItem.className = 'document-item';
        docItem.id = docId;
        docItem.innerHTML = `
            <div class="doc-info">
                <span class="doc-name" title="${file.name}">📄 ${file.name}</span>
                <span class="doc-status queued" id="status-${docId}">Queued</span>
            </div>
            <div class="doc-details" id="details-${docId}">Uploading file...</div>
        `;
        documentList.prepend(docItem);

        // Track upload state locally
        const docRecord = {
            id: docId,
            filename: file.name,
            status: 'queued',
            jobId: null
        };
        activeDocuments.push(docRecord);

        // 2. Perform file upload
        const formData = new FormData();
        formData.append('file', file);

        try {
            const response = await fetch('/api/upload', {
                method: 'POST',
                body: formData
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.detail || 'Upload failed');
            }

            const data = await response.json();
            
            // Update item with job ID
            docRecord.jobId = data.job_id;
            document.getElementById(`details-${docId}`).innerText = `Job Enqueued (ID: ${data.job_id})`;
            
            // 3. Start polling the background ingestion job status
            pollIngestionJob(data.job_id, docId);

        } catch (error) {
            console.error('File upload error:', error);
            docRecord.status = 'failed';
            const badge = document.getElementById(`status-${docId}`);
            badge.className = 'doc-status failed';
            badge.innerText = 'Failed';
            document.getElementById(`details-${docId}`).innerText = error.message;
            updateControlsState();
        }
    }

    function pollIngestionJob(jobId, docId) {
        const intervalId = setInterval(async () => {
            try {
                const response = await fetch(`/api/jobs/${jobId}`);
                if (!response.ok) throw new Error('Job lookup failed');
                const data = await response.json();

                const badge = document.getElementById(`status-${docId}`);
                const details = document.getElementById(`details-${docId}`);
                const docRecord = activeDocuments.find(d => d.id === docId);

                if (data.status === 'queued') {
                    badge.className = 'doc-status queued';
                    badge.innerText = 'Queued';
                    details.innerText = 'In task queue (waiting for worker...)';
                } else if (data.status === 'started') {
                    badge.className = 'doc-status started';
                    badge.innerText = 'Processing';
                    details.innerText = 'Parsing PDF text and saving vector embeddings...';
                    docRecord.status = 'started';
                } else if (data.status === 'finished') {
                    clearInterval(intervalId);
                    badge.className = 'doc-status finished';
                    badge.innerText = 'Success';
                    
                    const chunks = data.result?.chunks || 0;
                    const pages = data.result?.pages || 0;
                    details.innerText = `Successfully indexed! Chunks: ${chunks} | Pages: ${pages}`;
                    
                    docRecord.status = 'finished';
                    updateControlsState();
                    
                    // Append system alert to chat
                    appendMessage('system', `Document "${docRecord.filename}" parsed successfully! Vectors stored in Qdrant collection nodejs_docs.`);
                } else if (data.status === 'failed') {
                    clearInterval(intervalId);
                    badge.className = 'doc-status failed';
                    badge.innerText = 'Failed';
                    details.innerText = `Ingestion error: ${data.error || 'Unknown error'}`;
                    
                    docRecord.status = 'failed';
                    updateControlsState();
                }

            } catch (error) {
                console.error('Failed to poll ingestion status:', error);
                clearInterval(intervalId);
            }
        }, 1000);

        activeJobPolls[jobId] = intervalId;
    }

    // --- Chat Submissions and Polling ---

    chatForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const queryText = queryInput.value.trim();
        if (!queryText) return;

        // Reset input field immediately
        queryInput.value = '';
        
        // Append user question
        appendMessage('user', queryText);

        // Create Assistant answer placeholder
        const assistantMsgId = 'reply-' + Date.now();
        appendPlaceholderMessage(assistantMsgId);

        try {
            // Send query request to backend queue
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ query: queryText })
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.detail || 'Failed to submit chat');
            }

            const data = await response.json();
            
            // Poll job response
            pollChatJob(data.job_id, assistantMsgId);

        } catch (error) {
            console.error('Chat error:', error);
            updatePlaceholderMessage(assistantMsgId, 'failed', `Error: ${error.message}`);
        }
    });

    function pollChatJob(jobId, elementId) {
        const detailsContainer = document.getElementById(`job-info-${elementId}`);
        const textContainer = document.getElementById(`text-${elementId}`);
        
        const intervalId = setInterval(async () => {
            try {
                const response = await fetch(`/api/jobs/${jobId}`);
                if (!response.ok) throw new Error('Job status failed');
                const data = await response.json();

                if (data.status === 'queued') {
                    detailsContainer.innerHTML = `<span class="job-loader"></span> Queued on Redis (Job: ${jobId.substring(0, 8)})`;
                } else if (data.status === 'started') {
                    detailsContainer.innerHTML = `<span class="job-loader"></span> Worker processing similarity search & LLM response...`;
                } else if (data.status === 'finished') {
                    clearInterval(intervalId);
                    
                    // Hide loader container
                    detailsContainer.style.display = 'none';
                    
                    // Render final response text
                    // We can also parse markdown newline symbols to paragraph tags simple format
                    const formattedResult = data.result
                        .replace(/\n\n/g, '<br><br>')
                        .replace(/\n/g, '<br>');
                    textContainer.innerHTML = formattedResult;
                    
                    scrollToBottom();
                } else if (data.status === 'failed') {
                    clearInterval(intervalId);
                    detailsContainer.innerHTML = `❌ Job Failed`;
                    textContainer.innerHTML = `<span style="color: var(--color-danger)">An error occurred on the worker: ${data.error || 'Unknown exception'}</span>`;
                    scrollToBottom();
                }

            } catch (error) {
                console.error('Failed to poll chat job:', error);
                clearInterval(intervalId);
                detailsContainer.innerHTML = `⚠️ Connection error`;
            }
        }, 1000);

        activeJobPolls[jobId] = intervalId;
    }

    // --- DOM Helpers ---

    function appendMessage(role, text) {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${role}-message`;
        msgDiv.innerHTML = `
            <div class="message-content">
                <strong>${role === 'user' ? 'You' : 'System'}:</strong> ${text}
            </div>
        `;
        chatHistory.appendChild(msgDiv);
        scrollToBottom();
    }

    function appendPlaceholderMessage(id) {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message assistant-message';
        msgDiv.id = id;
        msgDiv.innerHTML = `
            <div class="message-content">
                <strong>Assistant:</strong>
                <div id="text-${id}" style="margin-top: 0.25rem;">
                    <em>Submitting job request to Redis...</em>
                </div>
                <div class="message-job-info assistant-job-info" id="job-info-${id}">
                    <span class="job-loader"></span> Queueing task...
                </div>
            </div>
        `;
        chatHistory.appendChild(msgDiv);
        scrollToBottom();
    }

    function updatePlaceholderMessage(id, status, text) {
        const textContainer = document.getElementById(`text-${id}`);
        const detailsContainer = document.getElementById(`job-info-${id}`);
        
        if (status === 'failed') {
            detailsContainer.innerHTML = `❌ Job Failed`;
            textContainer.innerHTML = `<span style="color: var(--color-danger)">${text}</span>`;
        }
        scrollToBottom();
    }

    function scrollToBottom() {
        chatHistory.scrollTop = chatHistory.scrollHeight;
    }

    // --- Start Polls ---
    
    // Check backend health immediately and every 2 seconds
    checkSystemStatus();
    setInterval(checkSystemStatus, 2000);
});
