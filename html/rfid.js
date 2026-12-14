// WebSocket Variablen
let socket;
let isConnected = false;
const RECONNECT_INTERVAL = 5000;
const HEARTBEAT_INTERVAL = 10000;
let heartbeatTimer = null;
let lastHeartbeatResponse = Date.now();
const HEARTBEAT_TIMEOUT = 20000;
let reconnectTimer = null;
let spoolDetected = false;

// WebSocket Funktionen
function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);

    heartbeatTimer = setInterval(() => {
        // Prüfe ob zu lange keine Antwort kam
        if (Date.now() - lastHeartbeatResponse > HEARTBEAT_TIMEOUT) {
            isConnected = false;
            updateConnectionStatus();
            if (socket) {
                socket.close();
                socket = null;
            }
            return;
        }

        if (!socket || socket.readyState !== WebSocket.OPEN) {
            isConnected = false;
            updateConnectionStatus();
            return;
        }

        try {
            // Sende Heartbeat
            socket.send(JSON.stringify({ type: 'heartbeat' }));
        } catch (error) {
            isConnected = false;
            updateConnectionStatus();
            if (socket) {
                socket.close();
                socket = null;
            }
        }
    }, HEARTBEAT_INTERVAL);
}

function initWebSocket() {
    // Clear any existing reconnect timer
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    // Wenn eine existierende Verbindung besteht, diese erst schließen
    if (socket) {
        socket.close();
        socket = null;
    }

    try {
        socket = new WebSocket('ws://' + window.location.host + '/ws');
        
        socket.onopen = function() {
            isConnected = true;
            updateConnectionStatus();
            startHeartbeat(); // Starte Heartbeat nach erfolgreicher Verbindung
        };
        
        socket.onclose = function() {
            if (document.querySelector('.nfc-data[data-ace]')) updateNfcData({});
            isConnected = false;
            updateConnectionStatus();
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            
            // Nur neue Verbindung versuchen, wenn kein Timer läuft
            if (!reconnectTimer) {
                reconnectTimer = setTimeout(() => {
                    initWebSocket();
                }, RECONNECT_INTERVAL);
            }
        };
        
        socket.onerror = function(error) {
            isConnected = false;
            updateConnectionStatus();
            if (heartbeatTimer) clearInterval(heartbeatTimer);

            // Bei Fehler Verbindung schließen und neu aufbauen
            if (socket) {
                socket.close();
                socket = null;
            }
        };
        
        socket.onmessage = function(event) {
            lastHeartbeatResponse = Date.now(); // Aktualisiere Zeitstempel bei jeder Server-Antwort
            
            const data = JSON.parse(event.data);
            if (data.type === 'amsData') {
                displayAmsData(data.payload);
            } else if (data.type === 'nfcTag') {
                updateNfcStatusIndicator(data.payload);
            } else if (data.type === 'nfcData') {
                updateNfcData(data.payload);
            } else if (data.type === 'writeNfcTag') {
                handleWriteNfcTagResponse(data.success);
            } else if (data.type === 'heartbeat') {
                // Optional: Spezifische Behandlung von Heartbeat-Antworten
                // Update status dots
                const bambuDot = document.getElementById('bambuDot');
                const spoolmanDot = document.getElementById('spoolmanDot');
                const ramStatus = document.getElementById('ramStatus');

                if (bambuDot) {
                    bambuDot.className = 'status-dot ' + (data.bambu_connected ? 'online' : 'offline');
                    // Add click handler only when offline
                    if (!data.bambu_connected) {
                        bambuDot.style.cursor = 'pointer';
                        bambuDot.onclick = function() {
                            if (socket && socket.readyState === WebSocket.OPEN) {
                                socket.send(JSON.stringify({
                                    type: 'reconnect',
                                    payload: 'bambu'
                                }));
                            }
                        };
                    } else {
                        bambuDot.style.cursor = 'default';
                        bambuDot.onclick = null;
                    }
                }
                if (spoolmanDot) {
                    spoolmanDot.className = 'status-dot ' + (data.spoolman_connected ? 'online' : 'offline');
                    // Add click handler only when offline
                    if (!data.spoolman_connected) {
                        spoolmanDot.style.cursor = 'pointer';
                        spoolmanDot.onclick = function() {
                            if (socket && socket.readyState === WebSocket.OPEN) {
                                socket.send(JSON.stringify({
                                    type: 'reconnect',
                                    payload: 'spoolman'
                                }));
                            }
                        };
                    } else {
                        spoolmanDot.style.cursor = 'default';
                        spoolmanDot.onclick = null;
                    }
                }
                if (ramStatus) {
                    ramStatus.textContent = `${data.freeHeap}k`;
                }
            }
            else if (data.type === 'setSpoolmanSettings') {
                if (data.payload == 'success') {
                    showNotification(`已保存 Spoolman 设置`, true);
                } else {
                    showNotification(`保存 Spoolman 设置失败`, false);
                }
            }
        };
    } catch (error) {
        isConnected = false;
        updateConnectionStatus();
        
        // Nur neue Verbindung versuchen, wenn kein Timer läuft
        if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
                initWebSocket();
            }, RECONNECT_INTERVAL);
        }
    }
}

function updateConnectionStatus() {
    const statusElement = document.querySelector('.connection-status');
    if (!isConnected) {
        statusElement.classList.remove('hidden');
        // Verzögerung hinzufügen, damit die CSS-Transition wirken kann
        setTimeout(() => {
            statusElement.classList.add('visible');
        }, 10);
    } else {
        statusElement.classList.remove('visible');
        // Warte auf das Ende der Fade-out Animation bevor wir hidden setzen
        setTimeout(() => {
            statusElement.classList.add('hidden');
        }, 300);
    }
}

// Event Listeners - MUST BE REGISTERED IMMEDIATELY
// Diese müssen VOR den anderen Scripts registriert werden, daher hier am Anfang!
document.addEventListener('filamentSelected', updateNfcInfo);

document.addEventListener('spoolmanError', function(event) {
    showNotification(`Spoolman 连接异常：${event.detail.message}`, false);
});

document.addEventListener("DOMContentLoaded", function() {
    initWebSocket();
    
});

function getSelectedSpool() {
    const id = Number(document.getElementById("selected-filament").dataset.spoolId);
    return window.getSpoolData().find(spool => spool.id === id);
}

function updateNfcInfo() {
    const selected = Boolean(getSelectedSpool());
    document.getElementById("nfcInfo").textContent = selected ? "" : "尚未选择料卷";
    for (const id of ["writeNfcButton", "writeNfcButtonBinary"]) {
        document.getElementById(id).classList.toggle("hidden", !selected);
    }
    updateSpoolButtons(selected);
}

function displayAmsData(amsData) {
    const amsDataContainer = document.getElementById('amsData');
    amsDataContainer.innerHTML = ''; 

    amsData.forEach((ams) => {
        // Bestimme den Anzeigenamen für das AMS
        const amsDisplayName = ams.ams_id === 255 ? '外置料卷' : `AMS ${ams.ams_id}`;
        
        const trayHTML = ams.tray.map(tray => {
            // Prüfe ob überhaupt Daten vorhanden sind
            const relevantFields = ['tray_type', 'tray_sub_brands', 'tray_info_idx', 'setting_id', 'cali_idx'];
            const hasAnyContent = relevantFields.some(field => 
                tray[field] !== null && 
                tray[field] !== undefined && 
                tray[field] !== '' &&
                tray[field] !== 'null'
            );

            // Bestimme den Anzeigenamen für das Tray
            const trayDisplayName = (ams.ams_id === 255) ? '外置料架' : `槽位 ${tray.id}`;

            // Nur für nicht-leere Trays den Button-HTML erstellen
            const buttonHtml = `
                <button class="spool-button" onclick="handleSpoolIn(${ams.ams_id}, ${tray.id})" 
                        style="position: absolute; top: -30px; left: -15px; 
                               background: none; border: none; padding: 0; 
                               cursor: pointer; display: none;">
                    <img src="spool_in.png" alt="装入料卷" style="width: 48px; height: 48px;">
                </button>`;
            
                        // Nur für nicht-leere Trays den Button-HTML erstellen
            const outButtonHtml = `
                <button class="spool-button" onclick="handleSpoolOut()" 
                        style="position: absolute; top: -35px; right: -15px; 
                               background: none; border: none; padding: 0; 
                               cursor: pointer; display: block;">
                    <img src="spool_in.png" alt="移除外置料卷" style="width: 48px; height: 48px; transform: rotate(180deg) scaleX(-1);">
                </button>`;

            const spoolmanButtonHtml = `
                <button class="spool-button" onclick="handleSpoolmanSettings('${tray.tray_info_idx}', '${tray.setting_id}', '${tray.cali_idx}', '${tray.nozzle_temp_min}', '${tray.nozzle_temp_max}')" 
                        style="position: absolute; bottom: 0px; right: 0px; 
                               background: none; border: none; padding: 0; 
                               cursor: pointer; display: none;">
                    <img src="set_spoolman.png" alt="发送设置到 Spoolman" style="width: 38px; height: 38px;">
                </button>`;

            if (!hasAnyContent) {
                return `
                    <div class="tray">
                        <p class="tray-head">${trayDisplayName}</p>
                        <p>
                            ${(ams.ams_id === 255 && tray.tray_type === '') ? buttonHtml : ''}
                            空槽
                        </p>
                    </div>
                    <hr>`;
            }

            // Generiere den Type mit Color-Box zusammen
            const typeWithColor = tray.tray_type ? 
                `<p>材质：${tray.tray_type} ${tray.tray_color ? `<span style="
                    background-color: #${tray.tray_color}; 
                    width: 20px; 
                    height: 20px; 
                    display: inline-block; 
                    vertical-align: middle;
                    border: 1px solid #333;
                    border-radius: 3px;
                    margin-left: 5px;"></span>` : ''}</p>` : '';

            // Array mit restlichen Tray-Eigenschaften
            const trayProperties = [
                { key: 'tray_sub_brands', label: '系列' },
                { key: 'tray_info_idx', label: '耗材编号' },
                { key: 'setting_id', label: '配置编号' },
                { key: 'cali_idx', label: '校准编号' }
            ];

            // Nur gültige Felder anzeigen
            const trayDetails = trayProperties
                .filter(prop => 
                    tray[prop.key] !== null && 
                    tray[prop.key] !== undefined && 
                    tray[prop.key] !== '' &&
                    tray[prop.key] !== 'null'
                )
                .map(prop => {
                    // Spezielle Behandlung für setting_id
                    if (prop.key === 'cali_idx' && tray[prop.key] === '-1') {
                        return `<p>${prop.label}：未校准</p>`;
                    }
                    return `<p>${prop.label}: ${tray[prop.key]}</p>`;
                })
                .join('');

            // Temperaturen nur anzeigen, wenn beide nicht 0 sind
            const tempHTML = (tray.nozzle_temp_min > 0 && tray.nozzle_temp_max > 0) 
                ? `<p>喷嘴温度：${tray.nozzle_temp_min}°C - ${tray.nozzle_temp_max}°C</p>`
                : '';

            return `
                <div class="tray" ${tray.tray_color ? `style="border-left: 4px solid #${tray.tray_color};"` : 'style="border-left: 4px solid #007bff;"'}>
                    <div style="position: relative;">
                        ${buttonHtml}
                        <p class="tray-head">${trayDisplayName}</p>
                        ${typeWithColor}
                        ${trayDetails}
                        ${tempHTML}
                        ${(ams.ams_id === 255 && tray.tray_type !== '') ? outButtonHtml : ''}
                        ${(tray.setting_id != "" && tray.setting_id != "null") ? spoolmanButtonHtml : ''}
                    </div>
                    
                </div>`;
        }).join('');

        const amsInfo = `
            <div class="feature">
                <h3>${amsDisplayName}:</h3>
                <div id="trayContainer">
                    ${trayHTML}
                </div>
            </div>`;
        
        amsDataContainer.innerHTML += amsInfo;
    });
}

// Neue Funktion zum Anzeigen/Ausblenden der Spool-Buttons
function updateSpoolButtons(show) {
    const spoolButtons = document.querySelectorAll('.spool-button');
    spoolButtons.forEach(button => {
        button.style.display = show ? 'block' : 'none';
    });
}

function handleSpoolmanSettings(tray_info_idx, setting_id, cali_idx, nozzle_temp_min, nozzle_temp_max) {
    const selectedSpool = getSelectedSpool();
    if (!selectedSpool) return showNotification("请先选择料卷", false);

    const payload = {
        type: 'setSpoolmanSettings',
        payload: {
            filament_id: selectedSpool.filament.id,
            tray_info_idx: tray_info_idx,
            setting_id: setting_id,
            cali_idx: cali_idx,
            temp_min: nozzle_temp_min,
            temp_max: nozzle_temp_max
        }
    };

    try {
        socket.send(JSON.stringify(payload));
        showNotification(`已向 Spoolman 发送设置`, true);
    } catch (error) {
        console.error("发送失败 settings to Spoolman:", error);
        showNotification("发送失败", false);
    }
}

function handleSpoolOut() {
    // Erstelle Payload
    const payload = {
        type: 'setBambuSpool',
        payload: {
            amsId: 255,
            trayId: 254,
            color: "FFFFFF",
            nozzle_temp_min: 0,
            nozzle_temp_max: 0,
            type: "",
            brand: ""
        }
    };

    try {
        socket.send(JSON.stringify(payload));
        showNotification(`外置料卷已移除，请稍候`, true);
    } catch (error) {
        console.error("Fehler beim Senden der WebSocket Nachricht:", error);
        showNotification("发送失败", false);
    }
}

// Neue Funktion zum Behandeln des Spool-In-Klicks
function handleSpoolIn(amsId, trayId) {
    // Prüfe WebSocket Verbindung zuerst
    if (!socket || socket.readyState !== WebSocket.OPEN) {
        showNotification("秤的连接已断开", false);
        console.error("WebSocket not connected");
        return;
    }

    // Hole das ausgewählte Filament
    const selectedSpool = getSelectedSpool();
    if (!selectedSpool) {
        showNotification("请先选择料卷", false);
        return;
    }

    // Temperaturwerte extrahieren
    let minTemp = "175";
    let maxTemp = "275";

    if (Array.isArray(selectedSpool.filament.nozzle_temperature) && 
        selectedSpool.filament.nozzle_temperature.length >= 2) {
        minTemp = selectedSpool.filament.nozzle_temperature[0];
        maxTemp = selectedSpool.filament.nozzle_temperature[1];
    }

    // Erstelle Payload
    const payload = {
        type: 'setBambuSpool',
        payload: {
            amsId: amsId,
            trayId: trayId,
            color: selectedSpool.filament.color_hex || "FFFFFF",
            nozzle_temp_min: parseInt(minTemp),
            nozzle_temp_max: parseInt(maxTemp),
            type: selectedSpool.filament.material,
            brand: selectedSpool.filament.vendor.name,
            tray_info_idx: selectedSpool.filament.extra?.bambu_idx?.replace(/['"]+/g, '').trim() || '',
            cali_idx: "-1"  // Default-Wert setzen
        }
    };

    // Prüfe, ob der Key cali_idx vorhanden ist und setze ihn
    if (selectedSpool.filament.extra?.bambu_cali_id) {
        payload.payload.cali_idx = selectedSpool.filament.extra?.bambu_cali_id.replace(/['"]+/g, '').trim();
    }

    // Prüfe, ob der Key bambu_setting_id vorhanden ist
    if (selectedSpool.filament.extra?.bambu_setting_id) {
        payload.payload.bambu_setting_id = selectedSpool.filament.extra?.bambu_setting_id.replace(/['"]+/g, '').trim();
    }

    console.log("Spool-In Payload:", payload);

    try {
        socket.send(JSON.stringify(payload));
        showNotification(`已发送至 AMS ${amsId} 的槽位 ${trayId}，请稍候`, true);
    } catch (error) {
        console.error("Fehler beim Senden der WebSocket Nachricht:", error);
        showNotification("发送失败", false);
    }
}

function updateNfcStatusIndicator(data) {
    const indicator = document.getElementById('nfcStatusIndicator');
    
    if (data.found === 0) {
        if (document.querySelector('.nfc-data[data-ace]')) updateNfcData({});
        // Kein NFC Tag gefunden
        indicator.className = 'status-circle';
        spoolDetected = false;
    } else if (data.found === 1) {
        // NFC Tag erfolgreich gelesen
        indicator.className = 'status-circle success';
        spoolDetected = true;
    } else {
        // Fehler beim Lesen
        indicator.className = 'status-circle error';
        spoolDetected = true;
    }
}

async function showCompactAceSpool(card, id) {
    card.dataset.ace = String(id);
    const title = document.createElement('strong');
    title.textContent = 'ACE Pro · Spoolman #' + id;
    const details = document.createElement('p');
    details.textContent = '正在读取 Spoolman…';
    card.append(title, details);
    try {
        const config = await fetch('/api/url', {cache:'no-store'});
        if (!config.ok) throw Error('HTTP ' + config.status);
        const base = (await config.json()).spoolman_url;
        const url = new URL(base);
        if (!['http:', 'https:'].includes(url.protocol)) throw Error('Spoolman 地址无效');
        const response = await fetch(base.replace(/\/+$/, '') + '/api/v1/spool/' + id, {cache:'no-store'});
        if (!response.ok) throw Error('HTTP ' + response.status);
        const spool = await response.json();
        if (spool.id !== id || !spool.filament) throw Error('库存记录不匹配');
        const filament = spool.filament;
        const colors = (filament.multi_color_hexes || filament.color_hex || '')
            .split(',').map(c => c.trim().replace(/^#/, '')).filter(c => /^[0-9a-f]{6}$/i.test(c));
        details.textContent = [filament.vendor?.name, filament.material || '材质未填写'].filter(Boolean).join(' · ');
        const color = document.createElement('p');
        color.textContent = colors.length ? '颜色 ' + colors.map(c => '#' + c.toUpperCase()).join(' / ') : '颜色未填写';
        for (const hex of colors) {
            const swatch = document.createElement('span');
            swatch.style.cssText = 'display:inline-block;width:1.2em;height:1.2em;margin-left:.4em;vertical-align:middle;border:1px solid #777';
            swatch.style.backgroundColor = '#' + hex;
            color.appendChild(swatch);
        }
        card.appendChild(color);
    } catch (err) {
        details.textContent = '无法读取 Spoolman 耗材资料（' + err.message + '）';
    }
}

function updateNfcData(data) {
    // Den Container für den NFC Status finden
    const nfcStatusContainer = document.querySelector('.nfc-status-display');
    
    // Bestehende Daten-Anzeige entfernen falls vorhanden
    const existingData = nfcStatusContainer.querySelector('.nfc-data');
    if (existingData) {
        existingData.remove();
    }

    // Neues div für die Datenanzeige erstellen
    const nfcDataDiv = document.createElement('div');
    nfcDataDiv.className = 'nfc-data';
    if (Number.isSafeInteger(data?.ace_spool_id) && data.ace_spool_id > 0) {
        nfcStatusContainer.appendChild(nfcDataDiv);
        return showCompactAceSpool(nfcDataDiv, data.ace_spool_id);
    }

    // Wenn ein Fehler vorliegt oder keine Daten vorhanden sind
    if (!data || data.error || data.info || Object.keys(data).length === 0) {
        const message = data?.error || data?.info;
        if (message) {
            const translations = {
                'Empty Tag or Data not readable': '标签为空或数据无法读取',
                'Schreibe Tag...': '正在写入标签…',
                'Tag erfolgreich geschrieben': '标签写入成功',
                'Error writing to Tag': '标签写入失败',
                'Something went wrong': '读写标签时出错'
            };
            const notice = document.createElement('p');
            notice.className = data.error ? 'error-message' : 'info-message';
            notice.textContent = (data.error ? '错误：' : '提示：') + (translations[message] || message);
            nfcDataDiv.appendChild(notice);
        }
        nfcStatusContainer.appendChild(nfcDataDiv);
        return;
    }

    // HTML für die Datenanzeige erstellen
    let html = "";

    // Helper function to generate large color display for right column
    function generateLargeColorDisplay(data) {
        if (!data.color_hex && !data.multi_color_hexes) {
            return ''; // No color data
        }

        // Check if multi-color filament
        if (data.multi_color_hexes) {
            const colors = data.multi_color_hexes.split(',').map(c => c.trim());
            const direction = data.multi_color_direction || 'coaxial'; // Default to coaxial
            const isVertical = direction === 'longitudinal';

            // Build multi-color display - larger size for better visibility
            let colorBlocks = '';
            colors.forEach(color => {
                colorBlocks += `<div style="background-color: #${color}; flex: 1;"></div>`;
            });

            // Vertical (longitudinal): tall and narrow
            // Horizontal (coaxial): wide and short
            const width = isVertical ? '60px' : '80px';
            const height = isVertical ? '120px' : '80px';

            return `<div class="spool-color-large" style="
                display: flex;
                ${isVertical ? 'flex-direction: column;' : 'flex-direction: row;'}
                width: ${width};
                height: ${height};
                border: 2px solid #333;
                border-radius: 5px;
                overflow: hidden;
                box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            ">${colorBlocks}</div>`;
        } else {
            // Single color display - large rectangle
            return `<div style="
                background-color: #${data.color_hex};
                width: 80px;
                height: 100px;
                border: 2px solid #333;
                border-radius: 5px;
                box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            "></div>`;
        }
    }

    if(data.sm_id){
        const largeColorDisplay = generateLargeColorDisplay(data);

        // Build data column HTML
        let dataColumn = `
            <p><strong>品牌</strong> ${data.brand || '未填写'}</p>
            <p><strong>材质</strong> ${data.type || '未填写'}</p>
        `;

        // SKU anzeigen (wenn vorhanden)
        if (data.sku) {
            dataColumn += `<p><strong>SKU:</strong> ${data.sku}</p>`;
        }

        // Düsentemperatur anzeigen (wenn beide Werte vorhanden)
        if (data.min_temp && data.max_temp) {
            dataColumn += `<p><strong>喷嘴温度</strong> ${data.min_temp}°C - ${data.max_temp}°C</p>`;
        }

        // Betttemperatur anzeigen (wenn beide Werte vorhanden)
        if (data.bed_temp_min && data.bed_temp_max) {
            dataColumn += `<p><strong>热床温度</strong> ${data.bed_temp_min}°C - ${data.bed_temp_max}°C</p>`;
        }

        // Spoolman ID anzeigen
        dataColumn += `<p><strong>Spoolman 卷号</strong> ${data.sm_id} (<a href="${spoolmanUrl}/spool/show/${data.sm_id}">在 Spoolman 中查看</a>)</p>`;

        // Build 2-column layout
        html = `
        <div class="nfc-card-data" style="margin-top: 10px; display: grid; grid-template-columns: 1fr auto; gap: 15px; align-items: center;">
            <div class="data-column">
                ${dataColumn}
            </div>
            <div class="color-column">
                ${largeColorDisplay}
            </div>
        </div>
        `;
     }
     else if(data.location)
     {
        html = `
        <div class="nfc-card-data" style="margin-top: 10px;">
            <p><strong>位置</strong> ${data.location || '未填写'}</p>
        `;
     }
     else
     {
        html = `
        <div class="nfc-card-data" style="margin-top: 10px;">
            <p><strong>未知标签</strong></p>
        `;
     }

    

    // Nur wenn eine sm_id vorhanden ist, aktualisiere die Dropdowns
    if (data.sm_id) {
        const spoolsData = window.getSpoolData();
        if (spoolsData && spoolsData.length > 0) {
            const matchingSpool = spoolsData.find(spool => spool.id === parseInt(data.sm_id));
            if (matchingSpool) {
            // Zuerst Hersteller-Dropdown aktualisieren
            document.getElementById("vendorSelect").value = matchingSpool.filament.vendor.id;
            
            // Dann Filament-Dropdown aktualisieren und Spule auswählen
            updateFilamentDropdown();
            setTimeout(() => {
                // Warte kurz bis das Dropdown aktualisiert wurde
                selectFilament(matchingSpool);
            }, 100);
            }
        }
    }

    html += '</div>';
    nfcDataDiv.innerHTML = html;

    
    // Neues div zum Container hinzufügen
    nfcStatusContainer.appendChild(nfcDataDiv);
}

function writeNfcTag() {
    if(!spoolDetected || confirm("确认覆盖这张标签吗？") == true){
        const selectedSpool = getSelectedSpool();
        if (!selectedSpool) {
            alert('请先选择料卷。');
            return;
        }

        // Temperaturwerte korrekt extrahieren
        let minTemp = "175";
        let maxTemp = "275";

        if (Array.isArray(selectedSpool.filament.nozzle_temperature) &&
            selectedSpool.filament.nozzle_temperature.length >= 2) {
            minTemp = String(selectedSpool.filament.nozzle_temperature[0]);
            maxTemp = String(selectedSpool.filament.nozzle_temperature[1]);
        }

        // Farbe extrahieren (unterstützt sowohl color_hex als auch multi_color_hexes)
        let colorHex = "FFFFFF";
        if (selectedSpool.filament.multi_color_hexes) {
            // Multi-color: Nimm erste Farbe
            const colors = selectedSpool.filament.multi_color_hexes.split(',');
            colorHex = colors[0].trim().replace('#', '');
        } else if (selectedSpool.filament.color_hex) {
            colorHex = selectedSpool.filament.color_hex.replace('#', '');
        }

        // Erstelle das NFC-Datenpaket mit korrekten Datentypen
        const nfcData = {
            color_hex: colorHex,
            type: selectedSpool.filament.material,
            min_temp: minTemp,
            max_temp: maxTemp,
            brand: selectedSpool.filament.vendor.name,
            sm_id: String(selectedSpool.id), // Konvertiere zu String
            sku: selectedSpool.filament.name || ""
        };

        if (socket?.readyState === WebSocket.OPEN) {
            const writeButton = document.getElementById("writeNfcButton");
            writeButton.classList.add("writing");
            writeButton.textContent = "正在写入";
            socket.send(JSON.stringify({
                type: 'writeNfcTag',
                tagType: 'spool',
                payload: nfcData
            }));
        } else {
            alert('与秤的连接已断开，请检查网络。');
        }
    }
}

function writeNfcTagBinary() {
    if(!spoolDetected || confirm("确认用 ACE Pro 格式覆盖这张标签吗？") == true){
        const selectedSpool = getSelectedSpool();
        if (!selectedSpool) {
            alert('请先选择料卷。');
            return;
        }

        if (socket?.readyState === WebSocket.OPEN) {
            const writeButton = document.getElementById("writeNfcButtonBinary");
            writeButton.classList.add("writing");
            writeButton.textContent = "正在写入";
            socket.send(JSON.stringify({
                type: 'writeNfcTagBinary',
                spoolId: selectedSpool.id
            }));
        } else {
            alert('与秤的连接已断开，请检查网络。');
        }
    }
}

function writeLocationNfcTag() {
    const selectedText = document.getElementById("locationSelect").value;
    if (!selectedText) return;
    if (!spoolDetected || confirm("确认覆盖这张标签吗？")) {
        // Erstelle das NFC-Datenpaket mit korrekten Datentypen
        const nfcData = {
            location: String(selectedText)
        };


        if (socket?.readyState === WebSocket.OPEN) {
            const writeButton = document.getElementById("writeLocationNfcButton");
            writeButton.classList.add("writing");
            writeButton.textContent = "正在写入";
            socket.send(JSON.stringify({
                type: 'writeNfcTag',
                tagType: 'location',
                payload: nfcData
            }));
        } else {
            alert('与秤的连接已断开，请检查网络。');
        }
    }
}

function handleWriteNfcTagResponse(success) {
    const writeButton = document.getElementById("writeNfcButton");
    const writeButtonBinary = document.getElementById("writeNfcButtonBinary");
    const writeLocationButton = document.getElementById("writeLocationNfcButton");
    if(writeButton.classList.contains("writing")){
        writeButton.classList.remove("writing");
        writeButton.classList.add(success ? "success" : "error");
        writeButton.textContent = success ? "写入成功" : "写入失败";
        
        setTimeout(() => {
            writeButton.classList.remove("success", "error");
            writeButton.textContent = "写入 JSON 标签";
        }, 5000);
    }
    if(writeButtonBinary.classList.contains("writing")){
        writeButtonBinary.classList.remove("writing");
        writeButtonBinary.classList.add(success ? "success" : "error");
        writeButtonBinary.textContent = success ? "写入成功" : "写入失败";

        setTimeout(() => {
            writeButtonBinary.classList.remove("success", "error");
            writeButtonBinary.textContent = "写入 ACE Pro 标签";
        }, 5000);
    }

    if(writeLocationButton.classList.contains("writing")){
        writeLocationButton.classList.remove("writing");
        writeLocationButton.classList.add(success ? "success" : "error");
        writeLocationButton.textContent = success ? "写入成功" : "写入失败";

        setTimeout(() => {
            writeLocationButton.classList.remove("success", "error");
            writeLocationButton.textContent = "写入位置标签";
        }, 5000);
    }

    
}

function showNotification(message, isSuccess) {
    const notification = document.createElement('div');
    notification.className = `notification ${isSuccess ? 'success' : 'error'}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    // Nach 3 Sekunden ausblenden
    setTimeout(() => {
        notification.classList.add('fade-out');
        setTimeout(() => {
            notification.remove();
        }, 300);
    }, 3000);
}
