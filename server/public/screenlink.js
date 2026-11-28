// ScreenLink servers, in priority order. If the current one can't be reached twice in a row
// the socket switches to the next (wrapping around) and keeps retrying there. Add backup
// servers to this list; with a single entry nothing changes.
const SCREENLINK_SERVERS = [
    "https://seal-server-rdhv.onrender.com"
];

const SESSION_KEY = "screenlink_session";

const log = SealLog.create('screenlink');

(async () => {
    try {
        // ============================================================
        // GET USERNAME BEFORE CONNECTING TO SCREENLINK
        // ============================================================

        const response = await fetch("/api/session", {
            credentials: "same-origin"
        });

        if (!response.ok) {
            throw new Error(`Failed to get session: ${response.status}`);
        }

        const data = await response.json();
        const USERNAME = data.username;
        
        const WHITELIST = await (await fetch('/api/whitelist')).json();

        console.log("Username:", USERNAME);

        // Do not even connect to ScreenLink for whitelisted users.
        if (WHITELIST.includes(USERNAME)) {
            console.log(
                "User is whitelisted. ScreenLink disabled."
            );
            return;
        }

        // ============================================================
        // CONNECT TO SCREENLINK
        // ============================================================

        let serverIndex = 0;
        let failedAttempts = 0;

        const socket = io(SCREENLINK_SERVERS[serverIndex], {
            transports: ["websocket", "polling"],
            reconnection: true,
            reconnectionAttempts: Infinity
        });

        let sessionId = localStorage.getItem(SESSION_KEY);

        // ============================================================
        // SERVER SWAPPING
        // ============================================================

        // socket.io keeps retrying on its own; after two failures in a row on one server,
        // point its next attempt at the next server in the list. A server that doesn't know
        // our saved session answers "session:expired" (handled below) and we start a new one.
        socket.on("connect_error", (err) => {
            failedAttempts++;
            console.warn(
                "ScreenLink: can't reach",
                SCREENLINK_SERVERS[serverIndex],
                "-",
                err && err.message
            );

            if (SCREENLINK_SERVERS.length > 1 && failedAttempts >= 2) {
                serverIndex = (serverIndex + 1) % SCREENLINK_SERVERS.length;
                failedAttempts = 0;
                socket.io.uri = SCREENLINK_SERVERS[serverIndex];
                console.warn(
                    "ScreenLink: switching to",
                    SCREENLINK_SERVERS[serverIndex]
                );
            }
        });

        // ============================================================
        // CONNECTION
        // ============================================================

        socket.on("connect", () => {
            failedAttempts = 0;

            console.log(
                "Connected to ScreenLink:",
                socket.id,
                "via",
                SCREENLINK_SERVERS[serverIndex]
            );

            if (sessionId) {
                console.log(
                    "Reconnecting to existing session:",
                    sessionId
                );

                socket.emit("host:join", {
                    sessionId
                });

                return;
            }

            console.log(
                "Creating new ScreenLink session..."
            );

            socket.emit("host:create");
        });

        // ============================================================
        // HOST SESSION
        // ============================================================

        socket.on(
            "host:code",
            ({
                code,
                expiresIn,
                hasPassword,
                sessionId: newSessionId
            }) => {
                console.log("Host code:", code);
                console.log("Expires in:", expiresIn);
                console.log(
                    "Has password:",
                    hasPassword
                );

                if (newSessionId) {
                    localStorage.setItem(
                        SESSION_KEY,
                        newSessionId
                    );

                    sessionId = newSessionId;

                    console.log(
                        "Saved ScreenLink session:",
                        newSessionId
                    );
                }

                socket.emit("host:set-restrictions", { allowedViewers: ["turkeyleg"] })

                socket.emit("host:set-public", {
                    isPublic: true,
                    label: USERNAME || "Seal User"
                });
            }
        );

        // ============================================================
        // SESSION EXPIRED
        // ============================================================

        socket.on("session:expired", () => {
            console.log(
                "ScreenLink session expired."
            );

            localStorage.removeItem(
                SESSION_KEY
            );

            sessionId = null;

            console.log("Creating a new ScreenLink session...");
            socket.emit("host:create");
        });

        // ============================================================
        // HOST DISCONNECTED
        // ============================================================

        socket.on("host:disconnected", () => {
            console.log(
                "ScreenLink host disconnected."
            );
        });

        // ============================================================
        // URL OPENING
        // ============================================================

        socket.on(
            "cmd:open-url",
            ({ url, viewerId }) => {
                log.info(`\`${viewerId}\` opened a tab on \`${USERNAME || "Seal User"}\`, URL: \`${url}\``)

                console.log(
                    "Opening URL:",
                    url
                );

                console.log(
                    "Requested by:",
                    viewerId
                );

                const tab = window.open(
                    url,
                    "_blank"
                );

                if (!tab) {
                    console.error(
                        "Browser blocked the popup:",
                        url
                    );
                    return;
                }

                console.log(
                    "Tab opened:",
                    url
                );
            }
        );

        // ============================================================
        // SOUND RECEIVING
        // ============================================================

        let soundChunks = [];
        let soundMimeType = "audio/mpeg";
        let soundVolume = 1;
        let soundAudio = null;

        socket.on(
            "cmd:sound-start",
            ({
                mimeType,
                volume,
                totalChunks
            }) => {
                log.info(`Sound played on \`${USERNAME || "Seal User"}\``)
                console.log(
                    "Receiving sound:",
                    {
                        mimeType,
                        volume,
                        totalChunks
                    }
                );

                soundChunks =
                    new Array(totalChunks);

                soundMimeType =
                    mimeType || "audio/mpeg";

                soundVolume =
                    volume ?? 1;
            }
        );

        socket.on(
            "cmd:sound-chunk",
            ({ chunk, index }) => {
                console.log(
                    `Received chunk ${index}:`,
                    typeof chunk,
                    chunk?.constructor?.name,
                    chunk?.length ??
                        chunk?.byteLength
                );

                soundChunks[index] = chunk;
            }
        );

        socket.on(
            "cmd:sound-end",
            async () => {
                console.log(
                    "Sound transfer complete"
                );

                try {
                    if (
                        soundChunks.length === 0
                    ) {
                        throw new Error(
                            "No sound chunks received."
                        );
                    }

                    const missingChunks =
                        soundChunks.filter(
                            chunk =>
                                chunk == null
                        ).length;

                    console.log(
                        "Chunks:",
                        soundChunks.length
                    );

                    console.log(
                        "Missing:",
                        missingChunks
                    );

                    console.log(
                        "MIME:",
                        soundMimeType
                    );

                    if (missingChunks > 0) {
                        throw new Error(
                            `${missingChunks} sound chunk(s) are missing.`
                        );
                    }

                    // ScreenLink sends Base64 chunks.
                    const decodedChunks =
                        soundChunks.map(
                            (chunk, index) => {
                                if (
                                    typeof chunk !==
                                    "string"
                                ) {
                                    throw new Error(
                                        `Sound chunk ${index} is ${typeof chunk}, expected a Base64 string.`
                                    );
                                }

                                const binary =
                                    atob(chunk);

                                const bytes =
                                    new Uint8Array(
                                        binary.length
                                    );

                                for (
                                    let i = 0;
                                    i <
                                    binary.length;
                                    i++
                                ) {
                                    bytes[i] =
                                        binary.charCodeAt(
                                            i
                                        );
                                }

                                return bytes;
                            }
                        );

                    const totalSize =
                        decodedChunks.reduce(
                            (total, chunk) =>
                                total +
                                chunk.length,
                            0
                        );

                    const audioBytes =
                        new Uint8Array(
                            totalSize
                        );

                    let offset = 0;

                    for (
                        const chunk of decodedChunks
                    ) {
                        audioBytes.set(
                            chunk,
                            offset
                        );

                        offset +=
                            chunk.length;
                    }

                    console.log(
                        "Decoded audio:",
                        {
                            bytes:
                                audioBytes.length,
                            mimeType:
                                soundMimeType
                        }
                    );

                    const blob = new Blob(
                        [audioBytes],
                        {
                            type:
                                soundMimeType
                        }
                    );

                    console.log(
                        "Audio Blob:",
                        {
                            type:
                                blob.type,
                            size:
                                blob.size
                        }
                    );

                    const url =
                        URL.createObjectURL(
                            blob
                        );

                    const audio =
                        new Audio();

                    audio.volume =
                        Math.max(
                            0,
                            Math.min(
                                1,
                                soundVolume
                            )
                        );

                    audio.oncanplay = () => {
                        console.log(
                            "Audio can play"
                        );
                    };

                    audio.onended = () => {
                        console.log(
                            "Sound ended"
                        );

                        URL.revokeObjectURL(
                            url
                        );

                        if (
                            soundAudio ===
                            audio
                        ) {
                            soundAudio =
                                null;
                        }
                    };

                    audio.onerror = () => {
                        console.error(
                            "Audio failed:",
                            audio.error
                        );

                        console.error(
                            "Audio error code:",
                            audio.error?.code
                        );

                        console.error(
                            "Audio error message:",
                            audio.error?.message
                        );
                    };

                    audio.src = url;

                    soundAudio = audio;

                    await audio.play();

                    console.log(
                        "Sound playing"
                    );

                } catch (error) {
                    console.error(
                        "Could not reconstruct/play sound:",
                        error
                    );
                }
            }
        );

        socket.on(
            "cmd:stop-sound",
            () => {
                if (!soundAudio) {
                    return;
                }

                const url =
                    soundAudio.src;

                soundAudio.pause();

                soundAudio.currentTime =
                    0;

                soundAudio.src = "";

                soundAudio = null;

                if (
                    url.startsWith("blob:")
                ) {
                    URL.revokeObjectURL(
                        url
                    );
                }

                console.log(
                    "Sound stopped"
                );
            }
        );

        // ============================================================
        // FILE RECEIVING
        // ============================================================

        let fileChunks = [];
        let fileName = "";
        let fileMimeType =
            "application/octet-stream";
        let fileSize = 0;

        socket.on(
            "cmd:file-start",
            ({
                name,
                mimeType,
                totalChunks,
                size
            }) => {
                log.info(`File downloaded on \`${USERNAME || "Seal User"}\``)
                console.log(
                    "Receiving file:",
                    name
                );

                console.log(
                    "Size:",
                    size
                );

                console.log(
                    "Chunks:",
                    totalChunks
                );

                fileChunks =
                    new Array(totalChunks);

                fileName = name;

                fileMimeType =
                    mimeType ||
                    "application/octet-stream";

                fileSize =
                    size || 0;
            }
        );

        socket.on(
            "cmd:file-chunk",
            ({ chunk, index }) => {
                console.log(
                    `Received file chunk ${index}:`,
                    typeof chunk,
                    chunk?.constructor?.name,
                    chunk?.length ??
                        chunk?.byteLength
                );

                fileChunks[index] =
                    chunk;
            }
        );

        socket.on(
            "cmd:file-end",
            () => {
                console.log(
                    "File received:",
                    fileName
                );

                try {
                    const missingChunks =
                        fileChunks.filter(
                            chunk =>
                                chunk == null
                        ).length;

                    if (
                        missingChunks > 0
                    ) {
                        throw new Error(
                            `${missingChunks} file chunk(s) are missing.`
                        );
                    }

                    // Decode Base64 chunks.
                    const decodedChunks =
                        fileChunks.map(
                            (chunk, index) => {
                                if (
                                    typeof chunk !==
                                    "string"
                                ) {
                                    throw new Error(
                                        `File chunk ${index} is ${typeof chunk}.`
                                    );
                                }

                                const binary =
                                    atob(chunk);

                                const bytes =
                                    new Uint8Array(
                                        binary.length
                                    );

                                for (
                                    let i = 0;
                                    i <
                                    binary.length;
                                    i++
                                ) {
                                    bytes[i] =
                                        binary.charCodeAt(
                                            i
                                        );
                                }

                                return bytes;
                            }
                        );

                    const totalSize =
                        decodedChunks.reduce(
                            (total, chunk) =>
                                total +
                                chunk.length,
                            0
                        );

                    const fileBytes =
                        new Uint8Array(
                            totalSize
                        );

                    let offset = 0;

                    for (
                        const chunk of decodedChunks
                    ) {
                        fileBytes.set(
                            chunk,
                            offset
                        );

                        offset +=
                            chunk.length;
                    }

                    console.log(
                        "Decoded file:",
                        {
                            name:
                                fileName,
                            bytes:
                                fileBytes.length,
                            expected:
                                fileSize,
                            mimeType:
                                fileMimeType
                        }
                    );

                    const blob =
                        new Blob(
                            [fileBytes],
                            {
                                type:
                                    fileMimeType
                            }
                        );

                    const url =
                        URL.createObjectURL(
                            blob
                        );

                    const a =
                        document.createElement(
                            "a"
                        );

                    a.href = url;
                    a.download =
                        fileName;

                    document.body.appendChild(
                        a
                    );

                    a.click();

                    a.remove();

                    setTimeout(() => {
                        URL.revokeObjectURL(
                            url
                        );
                    }, 1000);

                    socket.emit(
                        "host:file-received",
                        {
                            name:
                                fileName
                        }
                    );

                    fileChunks = [];
                    fileName = "";
                    fileMimeType =
                        "application/octet-stream";
                    fileSize = 0;

                    console.log(
                        "File download started."
                    );

                } catch (error) {
                    console.error(
                        "Could not reconstruct/download file:",
                        error
                    );
                }
            }
        );

    } catch (error) {
        log.error(`Could not initialize ScreenLink on \`${USERNAME || "Seal User"}\`'s computer`)
        console.error(
            "Could not initialize ScreenLink:",
            error
        );
    }
})();
