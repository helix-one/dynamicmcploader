document.addEventListener('DOMContentLoaded', () => {
    const serverList = document.getElementById('server-list');
    const sendBtn = document.getElementById('send-btn');
    const userInput = document.getElementById('user-input');
    const chatBox = document.getElementById('chat-box');
    const welcomeMessage = document.getElementById('welcome-message');

    let webSocket;

    function setupWebSocket() {
        // Construct WebSocket URL from the window location
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProtocol}//${window.location.host}/ws/chat`;
        
        webSocket = new WebSocket(wsUrl);

        webSocket.onopen = () => {
            console.log('WebSocket connection established.');
            sendBtn.disabled = false;
        };

        webSocket.onmessage = (event) => {
            const messageData = JSON.parse(event.data);
            handleStreamEvent(messageData);
        };

        webSocket.onerror = (error) => {
            console.error('WebSocket error:', error);
            appendMessage('WebSocket connection error.', 'agent');
        };

        webSocket.onclose = () => {
            console.log('WebSocket connection closed. Attempting to reconnect...');
            sendBtn.disabled = true;
            // Simple reconnect logic
            setTimeout(setupWebSocket, 3000);
        };
    }

    let currentAgentResponseContainer = null;

    function handleStreamEvent(event) {
        switch (event.type) {
            case 'tool_call':
                if (!currentAgentResponseContainer) { // Should not happen, but as a safeguard
                    currentAgentResponseContainer = appendMessage('', 'agent-thinking');
                }
                const toolCallBox = document.createElement('div');
                toolCallBox.className = 'tool-call-box';
                // Use a more robust selector, like a random ID, if multiple calls to the same tool can happen
                toolCallBox.dataset.toolName = event.data.name;
                toolCallBox.innerHTML = `
                    <div class="tool-call-header">Calling Tool: <strong>${event.data.name}</strong></div>
                    <pre>${JSON.stringify(event.data.args, null, 2)}</pre>
                    <div class="spinner"></div>
                `;
                currentAgentResponseContainer.querySelector('.agent-steps').appendChild(toolCallBox);
                break;

            case 'tool_result':
                const toolResultBox = currentAgentResponseContainer.querySelector(`.tool-call-box[data-tool-name='${event.data.name}']`);
                if (toolResultBox) {
                    const spinner = toolResultBox.querySelector('.spinner');
                    if(spinner) spinner.remove();
                    const resultPre = document.createElement('pre');
                    resultPre.className = 'tool-result';
                    // The result from the tool can be a string or a number, handle it safely
                    const resultContent = typeof event.data.result === 'string' ? event.data.result : JSON.stringify(event.data.result, null, 2);
                    resultPre.textContent = `Result: ${resultContent}`;
                    toolResultBox.appendChild(resultPre);
                }
                break;

            case 'final_answer':
                if (currentAgentResponseContainer) {
                    const finalAnswerBox = currentAgentResponseContainer.querySelector('.final-answer-box');
                    const thinkingSpinner = currentAgentResponseContainer.querySelector('.thinking-spinner');
                    if(thinkingSpinner) thinkingSpinner.remove();
                    finalAnswerBox.textContent = event.data;
                }
                break;

            case 'stream_end':
                sendBtn.disabled = false;
                userInput.disabled = false;
                userInput.focus();
                currentAgentResponseContainer = null;
                break;
            
            case 'error':
                if (currentAgentResponseContainer) {
                    const errorBox = currentAgentResponseContainer.querySelector('.final-answer-box');
                    errorBox.textContent = `Error: ${event.data}`;
                    const thinkingSpinner = currentAgentResponseContainer.querySelector('.thinking-spinner');
                    if(thinkingSpinner) thinkingSpinner.remove();
                }
                sendBtn.disabled = false;
                userInput.disabled = false;
                break;
        }
        chatBox.scrollTop = chatBox.scrollHeight;
    }

    function appendMessage(text, sender) {
        if (welcomeMessage && welcomeMessage.style.display !== 'none') {
            welcomeMessage.style.display = 'none';
        }
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${sender}-message`;
        
        if (sender === 'agent-thinking') {
            messageDiv.innerHTML = '<div class="agent-steps"></div><div class="thinking-spinner">Thinking...<div class="spinner"></div></div><div class="final-answer-box"></div>';
        } else {
            messageDiv.textContent = text;
        }

        chatBox.appendChild(messageDiv);
        chatBox.scrollTop = chatBox.scrollHeight;
        return messageDiv;
    }

    async function handleServerClick(event) {
        const serverItem = event.currentTarget;
        const serverName = serverItem.dataset.name;
        const statusIndicator = serverItem.querySelector('.status-indicator');
        const isActive = serverItem.dataset.active === 'true';

        if (isActive) {
            serverItem.dataset.active = 'false';
            statusIndicator.className = 'status-indicator status-gray';
            return;
        }

        statusIndicator.className = 'status-indicator status-yellow';

        try {
            const response = await fetch('/api/check_server', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ server_name: serverName })
            });
            const data = await response.json();

            if (data.status === 'ok') {
                serverItem.dataset.active = 'true';
                statusIndicator.className = 'status-indicator status-green';
            } else {
                serverItem.dataset.active = 'false';
                statusIndicator.className = 'status-indicator status-red';
                setTimeout(() => {
                    if (serverItem.dataset.active === 'false') {
                        statusIndicator.className = 'status-indicator status-gray';
                    }
                }, 2000);
            }
        } catch (error) {
            statusIndicator.className = 'status-indicator status-red';
            setTimeout(() => {
                statusIndicator.className = 'status-indicator status-gray';
            }, 2000);
        }
    }

    async function sendMessage() {
        const message = userInput.value.trim();
        if (!message || webSocket.readyState !== WebSocket.OPEN) return;

        appendMessage(message, 'user');
        currentAgentResponseContainer = appendMessage('', 'agent-thinking');
        userInput.value = '';
        sendBtn.disabled = true;
        userInput.disabled = true;

        const activeServerItems = serverList.querySelectorAll('.server-item[data-active="true"]');
        const activeServerNames = Array.from(activeServerItems).map(item => item.dataset.name);

        webSocket.send(JSON.stringify({ 
            message: message,
            active_servers: activeServerNames
        }));
    }

    async function loadInitialServers() {
        try {
            const response = await fetch('/api/servers');
            const serverNames = await response.json();
            serverList.innerHTML = '';
            serverNames.forEach(name => {
                const li = document.createElement('li');
                li.className = 'server-item';
                li.dataset.name = name;
                li.dataset.active = 'false';
                const statusIndicator = document.createElement('div');
                statusIndicator.className = 'status-indicator status-gray';
                const serverNameSpan = document.createElement('span');
                serverNameSpan.textContent = name;
                li.appendChild(statusIndicator);
                li.appendChild(serverNameSpan);
                li.addEventListener('click', handleServerClick);
                serverList.appendChild(li);
            });
        } catch (error) {
            console.error('Failed to load servers:', error);
            serverList.innerHTML = '<li>Failed to load servers.</li>';
        }
    }

    sendBtn.addEventListener('click', sendMessage);
    userInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') sendMessage();
    });

    loadInitialServers();
    setupWebSocket();
});
