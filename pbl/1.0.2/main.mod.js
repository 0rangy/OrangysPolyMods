import { PolyMod, MixinType } from "https://cdn.polymodloader.com/pml/PolyModLoader/0.6.3/PolyTypes.js";

class PolyBlockLoader extends PolyMod {
    log = (...args) => console.log("[PBL]", ...args);
    get = function (e, t, n, i) {
        if ("a" === n && !i)
            throw new TypeError(
                "Private accessor was defined without a getter"
            );
        if ("function" == typeof t ? e !== t || !i : !t.has(e))
            throw new TypeError(
                "Cannot read private member from an object whose class did not declare it"
            );
        return "m" === n ? i : "a" === n ? i.call(e) : i ? i.value : t.get(e);
    };
    addUrlsToList = (modelUrls) => {
        return Promise.all(
            modelUrls.map((modelUrl) => {
                return this.loadModelMetadata(modelUrl);
            })
        ).then(() => {
            this.hotLoadMain();
        });
    }
    loadModelMetadata = async (modelUrl) => {
        const existingModel = this.models.find((model) => model.url === modelUrl);
        if (null != existingModel) {
            this.log("Reusing loaded model metadata", modelUrl);
            this.registerModelWithApi(existingModel);
            return existingModel;
        }
        if (null == this.modelLoadPromises) this.modelLoadPromises = new Map();
        if (!this.modelLoadPromises.has(modelUrl)) {
            const metadataUrl = `${modelUrl}.json`;
            this.log("Loading model metadata", metadataUrl);
            this.modelLoadPromises.set(modelUrl, (async () => {
                let response;
                try {
                    response = await fetch(metadataUrl);
                } catch (error) {
                    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                    const wrappedError = new Error(
                        `Network request for model metadata failed at "${metadataUrl}". Check that the URL is reachable and that its server allows this game's origin through CORS. Browser error: ${detail}`,
                    );
                    wrappedError.cause = error;
                    throw wrappedError;
                }
                if (!response.ok) {
                    throw new Error(
                        `Model metadata request for "${metadataUrl}" returned HTTP ${response.status} ${response.statusText}`,
                    );
                }
                let json;
                try {
                    json = await response.json();
                } catch (error) {
                    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                    throw new Error(
                        `Could not parse JSON from model metadata "${metadataUrl}" (content type: ${response.headers.get("content-type") || "unknown"}). Browser error: ${detail}`,
                    );
                }
                if (null == json || "object" != typeof json.blocks) {
                    throw new Error(`Invalid model metadata at "${metadataUrl}": expected a JSON object with a "blocks" object`);
                }
                const blocks = {};
                const blockTextIds = [];
                for (const block in json.blocks) {
                    blockTextIds.push(block);
                    blocks[block] = {
                        categoryId: json.blocks[block].categoryId,
                        checksum: json.blocks[block].checksum,
                        sceneName: json.blocks[block].sceneName,
                        modelName: json.blocks[block].modelName,
                        editorOverlap: json.blocks[block].editorOverlap,
                        extraSettings: json.blocks[block].extraSettings || {},
                    };
                }
                const model = {
                    url: modelUrl,
                    blockIds: [],
                    blockTextIds,
                    blocks,
                    categories: json.categories || [],
                };
                this.models.push(model);
                this.log("Loaded model metadata", {
                    url: modelUrl,
                    blocks: blockTextIds.length,
                    categories: Object.keys(model.categories).length,
                });
                return model;
            })());
        }
        try {
            const model = await this.modelLoadPromises.get(modelUrl);
            if (!this.models.includes(model)) this.models.push(model);
            this.registerModelWithApi(model);
            return model;
        } catch (error) {
            this.modelLoadPromises.delete(modelUrl);
            throw error;
        }
    }
    registerModelWithApi = (model) => {
        const editorExtras = this.pApi.editorExtras;
        if (model.apiRegistered) return;
        editorExtras.registerModel(`${model.url}.glb`);
        const categoryEnum = this.pml.getFromPolyTrack(this.pApi.ObfNames.Editor.CategoriesEnum);
        if (null == categoryEnum || "object" != typeof categoryEnum) {
            throw new Error("PMLAPI editor category registry is unavailable");
        }
        for (const category in model.categories) {
            const icon = model.categories[category].icon;
            const previousIcon = this.registeredCategories.get(category);
            if (null != previousIcon && previousIcon !== icon) {
                throw new Error(`PolyBlockLoader category "${category}" has conflicting default blocks`);
            }
            if (null == previousIcon) {
                if (!Object.prototype.hasOwnProperty.call(categoryEnum, category)) {
                    editorExtras.registerCategory(category, icon);
                }
                this.registeredCategories.set(category, icon);
            }
        }
        const blockEnum = this.pml.getFromPolyTrack(this.pApi.ObfNames.Editor.BlocksEnum);
        if (null == blockEnum || "object" != typeof blockEnum) {
            throw new Error("PMLAPI editor block registry is unavailable");
        }
        model.blockIds = [];
        for (const block in model.blocks) {
            const previousModelUrl = this.registeredBlocks.get(block);
            if (null != previousModelUrl && previousModelUrl !== model.url) {
                throw new Error(`PolyBlockLoader block "${block}" is already registered by another model`);
            }
            if (null == previousModelUrl) {
                if (Object.prototype.hasOwnProperty.call(blockEnum, block)) {
                    throw new Error(`PolyBlockLoader block "${block}" is already registered`);
                }
                const definition = model.blocks[block];
                editorExtras.registerBlock(
                    block,
                    definition.categoryId,
                    definition.checksum,
                    definition.sceneName,
                    definition.modelName,
                    editorExtras.BlockColors.Environment,
                    definition.editorOverlap,
                    definition.extraSettings,
                );
                this.registeredBlocks.set(block, model.url);
            }
            model.blockIds.push(editorExtras.blockNumberFromId(block));
        }
        model.apiRegistered = true;
        this.log("Registered model with PMLAPI", {
            url: model.url,
            blocks: model.blockIds.length,
            categories: Object.keys(model.categories).length,
        });
    }
    rememberTrackMetadata = (metadata) => {
        const hasModelUrls = Array.isArray(metadata.urls) && metadata.urls.length > 0;
        if (hasModelUrls) {
            this.trackUrlsByMetadata.set(this.trackMetadataKey(metadata), metadata.urls);
        }
        if (null != metadata.offset || hasModelUrls) {
            this.log("Read modified track metadata", {
                name: metadata.name,
                offset: metadata.offset,
                modelUrls: hasModelUrls ? metadata.urls.length : 0,
            });
        }
        return metadata;
    }
    preloadTrackModelsFromExportString = async (trackString) => {
        if ("string" != typeof trackString) return;
        const normalizedTrackString = trackString.replace(/\s+/g, "");
        if (!normalizedTrackString.startsWith("PolyTrack2")) return;
        const decodeBase64Url = (value) => {
            const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
            if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return null;
            const unpadded = base64.replace(/=+$/, "");
            const remainder = unpadded.length % 4;
            if (remainder === 1) return null;
            let binary;
            try {
                binary = atob(unpadded + "=".repeat((4 - remainder) % 4));
            } catch {
                return null;
            }
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) {
                bytes[index] = binary.charCodeAt(index);
            }
            return bytes;
        };
        const inflateWithPolyTrack = (bytes, asText) => {
            const Inflate = this.pml.getFromPolyTrack("i(3075).Ay.Inflate");
            if ("function" != typeof Inflate) return null;
            const inflater = new Inflate(asText ? { to: "string" } : {});
            inflater.push(bytes, true);
            if (inflater.err) {
                throw new Error(`PolyTrack inflater error ${inflater.err}: ${inflater.msg || "unknown compression error"}`);
            }
            const result = inflater.result;
            if (asText && "string" != typeof result) {
                throw new Error("PolyTrack inflater did not return the expected text payload");
            }
            if (!asText && !(result instanceof Uint8Array)) {
                throw new Error("PolyTrack inflater did not return the expected byte payload");
            }
            return result;
        };
        const inflate = async (bytes, asText, stage) => {
            try {
                try {
                    const result = inflateWithPolyTrack(bytes, asText);
                    if (null != result) return result;
                } catch (error) {
                    this.log(`PolyTrack's inflater could not decode the ${stage}; trying browser decompression`, error);
                }
                if ("function" != typeof DecompressionStream) {
                    throw new Error("Neither PolyTrack's inflater nor browser decompression is available");
                }
                const stream = new Blob([bytes])
                    .stream()
                    .pipeThrough(new DecompressionStream("deflate"));
                const result = await new Response(stream).arrayBuffer();
                return asText ? new TextDecoder().decode(result) : new Uint8Array(result);
            } catch (error) {
                const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                const wrappedError = new Error(
                    `Could not decompress the ${stage} of this PolyTrack2 code (${bytes.length} compressed bytes). Browser error: ${detail}`,
                );
                wrappedError.cause = error;
                throw wrappedError;
            }
        };
        const outerCompressed = decodeBase64Url(normalizedTrackString.substring(10));
        if (null == outerCompressed) {
            this.log("Could not decode the PolyTrack2 export string; deferring to the standard importer");
            return;
        }
        let innerBase64;
        try {
            innerBase64 = await inflate(outerCompressed, true, "outer export envelope");
        } catch (error) {
            this.log("Could not inspect the PolyTrack2 export envelope; deferring to the standard importer", error);
            return;
        }
        const innerCompressed = decodeBase64Url(innerBase64);
        if (null == innerCompressed) {
            this.log("Could not decode the PolyTrack2 metadata payload; deferring to the standard importer");
            return;
        }
        let data;
        try {
            data = await inflate(innerCompressed, false, "inner track payload");
        } catch (error) {
            this.log("Could not inspect the PolyTrack2 track payload; deferring to the standard importer", error);
            return;
        }
        let cursor = 0;
        if (cursor >= data.length) throw new Error("PolyTrack2 metadata is truncated");
        const nameLength = data[cursor++];
        if (cursor + nameLength > data.length) throw new Error("PolyTrack2 track name is truncated");
        const trackName = new TextDecoder("utf-8").decode(data.subarray(cursor, cursor + nameLength));
        cursor += nameLength;
        if (cursor >= data.length) throw new Error("PolyTrack2 author metadata is truncated");
        const authorLength = data[cursor++];
        if (cursor + authorLength > data.length) throw new Error("PolyTrack2 track author is truncated");
        cursor += authorLength;
        if (cursor >= data.length) throw new Error("PolyTrack2 modification metadata is truncated");
        const modifiedFlag = data[cursor++];
        if (0 === modifiedFlag) {
            // No timestamp payload.
        } else if (1 === modifiedFlag) {
            if (cursor + 4 > data.length) throw new Error("PolyTrack2 modification timestamp is truncated");
            cursor += 4;
        } else {
            throw new Error("PolyTrack2 modification metadata has an invalid flag");
        }
        if (cursor >= data.length || data[cursor] !== 129) return;
        cursor++;
        if (cursor + 5 > data.length) throw new Error("PBL track metadata is truncated");
        const offset = new DataView(data.buffer, data.byteOffset, data.byteLength).getInt32(cursor, true);
        cursor += 4;
        const urlCount = data[cursor++];
        if (urlCount > 16) throw new Error(`PBL track metadata contains too many model URLs: ${urlCount}`);
        const urls = [];
        for (let index = 0; index < urlCount; index++) {
            if (cursor >= data.length) throw new Error("PBL model URL metadata is truncated");
            const length = data[cursor++];
            if (cursor + length > data.length) throw new Error("PBL model URL is truncated");
            urls.push(new TextDecoder("utf-8").decode(data.subarray(cursor, cursor + length)));
            cursor += length;
        }
        if (urls.length === 0) return;
        this.log("Preloading models from modified track metadata", {
            trackName,
            offset,
            modelUrls: urls,
        });
        const results = await Promise.allSettled(
            urls.map((modelUrl) => this.loadModelMetadata(modelUrl)),
        );
        const failures = results
            .map((result, index) => ({ result, modelUrl: urls[index] }))
            .filter(({ result }) => "rejected" === result.status);
        if (failures.length > 0) {
            const details = failures.map(({ result, modelUrl }) => {
                const error = result.reason;
                const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
                return `${modelUrl}: ${detail}`;
            });
            const wrappedError = new Error(
                `Could not preload model metadata for track "${trackName}" (${failures.length}/${urls.length} failed): ${details.join(" | ")}`,
            );
            wrappedError.cause = failures[0].result.reason;
            throw wrappedError;
        }
        this.hotLoadMain();
    }
    trackMetadataKey = (metadata) => {
        return JSON.stringify([
            metadata.name,
            metadata.author || null,
            null == metadata.lastModified ? null : new Date(metadata.lastModified).getTime(),
        ]);
    }
    promptUserForNewModel = () => {
        let menuDiv = document.getElementById("ui").children[0];

        let promptDiv = document.createElement("div");
        promptDiv.className = "nickname";

        let modelUrlHead = document.createElement("h1");
        modelUrlHead.innerText = "Model URL";
        modelUrlHead.style = "float: left;";
        promptDiv.appendChild(modelUrlHead);

        let urlInput = document.createElement("input");
        urlInput.type = "text";
        promptDiv.appendChild(urlInput);


        let warningh2 = document.createElement("h2");
        warningh2.style = "color: #f66;margin:5px;";
        warningh2.innerText = "Only install models from trusted sources!";
        promptDiv.appendChild(warningh2);

        let importButton = document.createElement("button");
        importButton.style = "float: right;";
        importButton.className = "button right";
        importButton.innerHTML = `<img class="button-icon" src="images/import.svg"> Import`;
        importButton.addEventListener("click", async () => {
            // this.pApi.soundManager.playUIClick();
            importButton.disabled = true;
            try {
                await this.hotLoadSimWorkerFromUrls([urlInput.value]);
                promptDiv.remove();
                this.showBlockList();
            } catch (error) {
                console.error("PolyBlockLoader failed to import model", error);
                warningh2.innerText = `Failed to import model: ${error.message}`;
                importButton.disabled = false;
            }
        });
        promptDiv.appendChild(importButton);

        let goBackButton = document.createElement("button");
        goBackButton.style = "float: left;";
        goBackButton.className = "button left";
        goBackButton.innerHTML = `<img class="button-icon" src="images/back.svg"> Back`;
        goBackButton.addEventListener("click", () => {
            // this.pApi.soundManager.playUIClick();
            promptDiv.remove();
            this.showBlockList();
        });
        promptDiv.appendChild(goBackButton);

        menuDiv.appendChild(promptDiv);
    };
    showBlockList = () => {
        const menuDiv = [...document.getElementById("ui").children].find(
            (elem) => elem.classList.contains("menu-ui"),
        );
        if (null == menuDiv) throw new Error("PolyBlockLoader could not find the PolyTrack menu UI");
        const hiddenMenuElements = [...menuDiv.children].filter(
            (element) =>
                element.classList.contains("info") ||
                element.classList.contains("button-bar"),
        );
        for (const element of hiddenMenuElements) element.classList.add("hidden");
        let modelsDiv = document.createElement("div");
        modelsDiv.className = "leaderboard";
        modelsDiv.style = `position: absolute;
                            top: 50%;
                            left: 50%;
                            transform: translate(-50%, -50%);`

        let loadedModelsLabel = document.createElement("h2");
        loadedModelsLabel.textContent = "Models for Current Track";
        modelsDiv.appendChild(loadedModelsLabel);

        let modelsContainer = document.createElement("div");
        modelsContainer.className = "container";
        modelsDiv.appendChild(modelsContainer);

        let selectedModel = null;
        for(let model of this.models) {
            let modelUrl = model.url;
            let modelDiv = document.createElement("div");
            modelDiv.style = `--text-color: #fff;
                --text-disabled-color: #5d6a7c;
                --surface-color: #28346a;
                --surface-secondary-color: #212b58;
                --surface-tertiary-color: #192042;
                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                --button-color: #112052;
                --button-hover-color: #334b77;
                --button-active-color: #151f41;
                --button-disabled-color: #313d53;
                scrollbar-color: #7272c2 #223;
                -webkit-tap-highlight-color: transparent;
                user-select: none;
                text-align: left;
                pointer-events: auto;
                font-family: ForcedSquare, Arial, sans-serif;
                line-height: 1;
                position: relative;
                margin: 10px 10px 0 10px;
                padding: 0;`;

            let modelMainButton = document.createElement("button");
            modelMainButton.id = `${modelUrl}`;
            modelMainButton.className = "button";
            modelMainButton.style = `    --text-color: #fff;
                --text-disabled-color: #5d6a7c;
                --surface-color: #28346a;
                --surface-secondary-color: #212b58;
                --surface-tertiary-color: #192042;
                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                --button-color: #112052;
                --button-hover-color: #334b77;
                --button-active-color: #151f41;
                --button-disabled-color: #313d53;
                scrollbar-color: #7272c2 #223;
                -webkit-tap-highlight-color: transparent;
                font-family: ForcedSquare, Arial, sans-serif;
                line-height: 1;
                position: relative;
                border: none;
                color: var(--text-color);
                font-size: 32px;
                pointer-events: auto;
                user-select: none;
                cursor: pointer;
                margin: 0;
                padding: 0;
                vertical-align: top;
                width: 100%;
                height: 100px;
                clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
                text-align: left;
                white-space: nowrap;`;
            modelMainButton.innerHTML = `<img src="${polyMod.iconSrc}" style="max-width:100px;max-height=100px;">`;
            modelMainButton.addEventListener("click", () => {
                if (selectedModel === modelMainButton) {
                    removeButton.disabled = true;
                    loadButton.disabled = true;
                    modelMainButton.style = `    --text-color: #fff;
                    --text-disabled-color: #5d6a7c;
                    --surface-color: #28346a;
                    --surface-secondary-color: #212b58;
                    --surface-tertiary-color: #192042;
                    --surface-transparent-color: rgba(40, 52, 106, 0.5);
                    --button-color: #112052;
                    --button-hover-color: #334b77;
                    --button-active-color: #151f41;
                    --button-disabled-color: #313d53;
                    scrollbar-color: #7272c2 #223;
                    -webkit-tap-highlight-color: transparent;
                    font-family: ForcedSquare, Arial, sans-serif;
                    line-height: 1;
                    position: relative;
                    border: none;
                    color: var(--text-color);
                    font-size: 32px;
                    pointer-events: auto;
                    user-select: none;
                    cursor: pointer;
                    margin: 0;
                    padding: 0;
                    vertical-align: top;
                    width: 100%;
                    height: 100px;
                    clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
                    text-align: left;
                    white-space: nowrap;`;
                    selectedModel = null;
                } else {
                    if (selectedModel) {
                        selectedModel.style = `    --text-color: #fff;
                                    --text-disabled-color: #5d6a7c;
                                    --surface-color: #28346a;
                                    --surface-secondary-color: #212b58;
                                    --surface-tertiary-color: #192042;
                                    --surface-transparent-color: rgba(40, 52, 106, 0.5);
                                    --button-color: #112052;
                                    --button-hover-color: #334b77;
                                    --button-active-color: #151f41;
                                    --button-disabled-color: #313d53;
                                    scrollbar-color: #7272c2 #223;
                                    -webkit-tap-highlight-color: transparent;
                                    font-family: ForcedSquare, Arial, sans-serif;
                                    line-height: 1;
                                    position: relative;
                                    border: none;
                                    color: var(--text-color);
                                    font-size: 32px;
                                    pointer-events: auto;
                                    user-select: none;
                                    cursor: pointer;
                                    margin: 0;
                                    padding: 0;
                                    vertical-align: top;
                                    width: 100%;
                                    height: 100px;
                                    clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
                                    text-align: left;
                                    white-space: nowrap;`;

                    }
                    modelMainButton.style = `    --text-color: #fff;
                                --text-disabled-color: #5d6a7c;
                                --surface-color: #28346a;
                                --surface-secondary-color: #212b58;
                                --surface-tertiary-color: #192042;
                                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                                --button-color: #112052;
                                --button-hover-color: #334b77;
                                --button-active-color: #151f41;
                                --button-disabled-color: #313d53;
                                scrollbar-color: #7272c2 #223;
                                -webkit-tap-highlight-color: transparent;
                                font-family: ForcedSquare, Arial, sans-serif;
                                background: var(--button-hover-color);
                                line-height: 1;
                                position: relative;
                                border: none;
                                color: var(--text-color);
                                font-size: 32px;
                                pointer-events: auto;
                                user-select: none;
                                cursor: pointer;
                                margin: 0;
                                padding: 0;
                                vertical-align: top;
                                width: 100%;
                                height: 100px;
                                clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%);
                                text-align: left;
                                white-space: nowrap;`;
                    selectedModel = modelMainButton;
                    removeButton.disabled = false;
                    loadButton.disabled = false;
                }
            });

            let leftDiv = document.createElement("div");
            leftDiv.style = `    --text-color: #fff;
                --text-disabled-color: #5d6a7c;
                --surface-color: #28346a;
                --surface-secondary-color: #212b58;
                --surface-tertiary-color: #192042;
                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                --button-color: #112052;
                --button-hover-color: #334b77;
                --button-active-color: #151f41;
                --button-disabled-color: #313d53;
                scrollbar-color: #7272c2 #223;
                -webkit-tap-highlight-color: transparent;
                color: var(--text-color);
                font-size: 32px;
                pointer-events: auto;
                user-select: none;
                cursor: pointer;
                text-align: left;
                white-space: nowrap;
                font-family: ForcedSquare, Arial, sans-serif;
                line-height: 1;
                display: inline-block;
                vertical-align: top;`;
            leftDiv.innerHTML = `<p style="    --text-color: #fff;
                --text-disabled-color: #5d6a7c;
                --surface-color: #28346a;
                --surface-secondary-color: #212b58;
                --surface-tertiary-color: #192042;
                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                --button-color: #112052;
                --button-hover-color: #334b77;
                --button-active-color: #151f41;
                --button-disabled-color: #313d53;
                scrollbar-color: #7272c2 #223;
                -webkit-tap-highlight-color: transparent;
                pointer-events: auto;
                user-select: none;
                cursor: pointer;
                text-align: left;
                white-space: nowrap;
                font-family: ForcedSquare, Arial, sans-serif;
                line-height: 1;
                margin: 0;
                padding: 12px;
                font-size: 28px;
                color: var(--text-color);">  ${modelUrl.split("://")[1]}<br>${this.loadedInEditor.indexOf(modelUrl) !== -1 ? "Included" : "Excluded"}</p>`;

            let rightDiv = document.createElement("div");
            rightDiv.style = `    --text-color: #fff;
                --text-disabled-color: #5d6a7c;
                --surface-color: #28346a;
                --surface-secondary-color: #212b58;
                --surface-tertiary-color: #192042;
                --surface-transparent-color: rgba(40, 52, 106, 0.5);
                --button-color: #112052;
                --button-hover-color: #334b77;
                --button-active-color: #151f41;
                --button-disabled-color: #313d53;
                scrollbar-color: #7272c2 #223;
                -webkit-tap-highlight-color: transparent;
                color: var(--text-color);
                font-size: 32px;
                pointer-events: auto;
                user-select: none;
                cursor: pointer;
                text-align: left;
                white-space: nowrap;
                font-family: ForcedSquare, Arial, sans-serif;
                line-height: 1;
                display: inline-block;
                vertical-align: top;`;

            modelMainButton.appendChild(leftDiv);
            modelMainButton.appendChild(rightDiv);
            modelDiv.appendChild(modelMainButton);
            modelsContainer.appendChild(modelDiv);
        }

        let buttonWrapper = document.createElement("div");
        buttonWrapper.className = "button-wapper";
        modelsDiv.appendChild(buttonWrapper);

        let backButton = document.createElement("button");
        backButton.className = "button back";
        backButton.style = "margin: 10px 0; float: left;padding: 10px";
        backButton.innerHTML = `<img class="button-icon" src="images/back.svg" style="margin: 0 5"> Back`;
        backButton.addEventListener("click", () => {
            // this.pApi.soundManager.playUIClick();
            for (const element of hiddenMenuElements) element.classList.remove("hidden");
            modelsDiv.remove();
        });
        buttonWrapper.appendChild(backButton);

        let addButton = document.createElement("button");
        addButton.className = "button back";
        addButton.style = "margin: 10px 0; float: left;padding: 10px";
        addButton.innerHTML = `<img class="button-icon" src="images/load.svg" style="margin: 0 5"> Add`;
        addButton.addEventListener("click", () => {
            // this.pApi.soundManager.playUIClick();
            modelsDiv.remove();
            this.promptUserForNewModel();
        });
        buttonWrapper.appendChild(addButton);

        let loadButton = document.createElement("button");
        loadButton.className = "button back";
        loadButton.style = "margin: 10px 0; float: left;padding: 10px";
        loadButton.innerHTML = `<img class="button-icon" src="images/load.svg" style="margin: 0 5"> Include/Exclude`;
        loadButton.addEventListener("click", () => {
            // this.pApi.soundManager.playUIClick();
            if(!selectedModel) return;
            this.trackUrlsSelected = true;
            this.loadedInEditor.indexOf(selectedModel.id) === -1 ? this.loadedInEditor.push(selectedModel.id) : this.loadedInEditor.splice(this.loadedInEditor.indexOf(selectedModel.id), 1);
            modelsDiv.remove();
            this.hotLoadSimWorkerFromUrls(this.loadedInEditor).then(() => this.showBlockList()).catch((error) => console.error("PolyBlockLoader failed to update editor models", error));
        });
        buttonWrapper.appendChild(loadButton);

        let removeButton = document.createElement("button");
        removeButton.className = "button back";
        removeButton.style =
        "margin: 10px 0; float: left;padding: 10px; margin-left: 0px;";
        removeButton.innerHTML = `<img class="button-icon" src="images/erase.svg" style="margin: 0 5"> Remove`;
        removeButton.title = "Registered blocks can only be unloaded by restarting PolyTrack";
        removeButton.addEventListener("click", () => {
            // this.pApi.soundManager.playUIClick();
            window.alert("PMLAPI cannot unload registered blocks during this session. Restart PolyTrack to remove the model.");
        });
        removeButton.disabled = true;
        loadButton.disabled = true;
    buttonWrapper.appendChild(removeButton);

        menuDiv.appendChild(modelsDiv);
    }
    o = async (e) => {
        var n, i, a, pml;
        pml = this.pml;
        const { Q1f: Color, THS: BufferAttribute, eaF: Mesh, G_z: MeshLambertMaterial, _4j: MeshStandardMaterial } = this.graphics;
        const { pP: mergeGeometries, ec: createGeometry } = this.geometryUtils;
        const o = {
            configuration: e,
            colors: new Map(e.colors.map(({ id: e }) => [e, null])),
            physicsShapeVertices: null,
        };
        this.get(this.loaderClass, this.partMap, "f").set(e.id, o);
        const l = await this.loadGltfs(this.modelUrls);
        function c(e, t, n, i, r, a) {
            const s = l.find((t) => t.scene.name == e);
            if (null == s)
                throw new Error('Scene "' + e + '" does not exist');
            const o = s.scene.getObjectByName(t);
            if (null == o)
                throw new Error(
                'Mesh "' + t + '" does not exist in scene "' + e + '"'
                );
            let c;
            if (0 == o.children.length) {
                const e = o,
                t = h(e, a);
                e.updateMatrixWorld(!0),
                t.applyMatrix4(e.matrix),
                (c = [t]);
            } else {
                (c = o.children.map((e) => h(e, a))),
                o.updateMatrixWorld(!0);
                for (const e of c) e.applyMatrix4(o.matrix);
            }
            let d = -1 / 0;
            if (i)
                for (const e of c)
                for (
                    let t = 0;
                    t < e.attributes.position.array.length;
                    t += 3
                )
                    d = Math.max(d, e.attributes.position.array[t + 1]);
            for (const e of c) {
                if (
                (e.scale(n ? -1 : 1, i ? -1 : 1, r ? -1 : 1),
                n || i || r)
                ) {
                const t = e.index;
                if (null != t)
                    for (let e = 0; e < t.count; e += 3) {
                    const n = t.getX(e),
                        i = t.getX(e + 1),
                        r = t.getX(e + 2);
                    t.setXYZ(e, n, r, i);
                    }
                else {
                    const t = e.attributes.position;
                    for (let e = 0; e < t.count; e += 3) {
                    const n = e,
                        i = e + 1,
                        r = e + 2,
                        a = t.getX(n),
                        s = t.getY(n),
                        o = t.getZ(n),
                        l = t.getX(i),
                        c = t.getY(i),
                        h = t.getZ(i),
                        d = t.getX(r),
                        u = t.getY(r),
                        p = t.getZ(r);
                    t.setXYZ(n, a, s, o),
                        t.setXYZ(i, d, u, p),
                        t.setXYZ(r, l, c, h);
                    }
                }
                }
                i && e.translate(0, d, 0);
            }
            return c;
        }
        function h(e, t) {
            const n = e.material;
            if (!(n instanceof MeshStandardMaterial))
                throw new Error("Material is not a MeshStandardMaterial");
            let i, r, a;
            if (Object.prototype.hasOwnProperty.call(t, n.name)) {
                const e = new Color(t[n.name]);
                (i = e.r), (r = e.g), (a = e.b);
            } else (i = n.color.r), (r = n.color.g), (a = n.color.b);
            const s = e.geometry.clone(),
                o = new Float32Array(s.attributes.position.array.length);
            for (let e = 0; e < o.length; e += 3)
                (o[e + 0] = i), (o[e + 1] = r), (o[e + 2] = a);
            return (s.attributes.color = new BufferAttribute(o, 3)), s;
        }
        let d = null;
        for (const t of e.colors) {
            const r = [];
            for (const [s, o, l] of e.models) {
                const e = c(
                s,
                o,
                null !== (n = null == l ? void 0 : l.flipX) &&
                    void 0 !== n &&
                    n,
                null !== (i = null == l ? void 0 : l.flipY) &&
                    void 0 !== i &&
                    i,
                null !== (a = null == l ? void 0 : l.flipZ) &&
                    void 0 !== a &&
                    a,
                t.colors
                );
                for (const t of e) r.push(t);
            }
            const l = mergeGeometries(r, !0).toNonIndexed();
            l.computeVertexNormals();
            const h = createGeometry(l),
                u = new Mesh(h, new MeshLambertMaterial({ vertexColors: !0 }));
            o.colors.set(t.id, u), null != d || (d = l);
        }
        if (null == d) throw new Error("Physics geometry is missing");
        if (!(d.attributes.position instanceof BufferAttribute))
            throw new Error("Vertices must use BufferAttribute");
        (o.physicsShapeVertices = new Float32Array(
            d.attributes.position.array
        ));
        this.get(this.loaderClass, this.partMap, "f").set(e.id, o);
    };
    loadGltfs = async(paths) => {
        return await Promise.all(
            paths.map((e) => {
                return new Promise((resolve) => {
                    this.gltfLoader.load(e, (t) => {
                        resolve(t);
                    });
                });
            })
        );
    }
    preInit = (pml) => {
        this.pml = pml;
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const A = u(h, c);`,
            tokenEnd: `const A = u(h, c);`,
            func: `
                const pblVanillaDataOffset = h;
                let pblOffset = null;
                let pblUrls = null;
                if (c[h] === 129) {
                    let pblCursor = h + 1;
                    if (pblCursor + 5 <= c.length) {
                        const pblDecodedOffset = new DataView(c.buffer, c.byteOffset, c.byteLength).getInt32(pblCursor, true);
                        pblCursor += 4;
                        const pblUrlCount = c[pblCursor++];
                        if (pblUrlCount <= 16) {
                            const pblDecodedUrls = [];
                            let pblValid = true;
                            for (let pblIndex = 0; pblIndex < pblUrlCount; pblIndex++) {
                                if (pblCursor >= c.length) {
                                    pblValid = false;
                                    break;
                                }
                                const pblLength = c[pblCursor++];
                                if (pblCursor + pblLength > c.length) {
                                    pblValid = false;
                                    break;
                                }
                                pblDecodedUrls.push(new TextDecoder("utf-8").decode(c.subarray(pblCursor, pblCursor + pblLength)));
                                pblCursor += pblLength;
                            }
                            if (pblValid) {
                                h = pblCursor;
                                pblOffset = pblDecodedOffset;
                                pblUrls = pblDecodedUrls;
                            }
                        }
                    }
                }
                let A = u(h, c);
                if (null == A && null != pblUrls) {
                    h = pblVanillaDataOffset;
                    pblOffset = null;
                    pblUrls = null;
                    A = u(h, c);
                }
                if (null != pblUrls && pblUrls.length > 0) {
                    ActivePolyModLoader.getMod("${this.modID}").addUrlsToList(pblUrls).catch((error) => console.error("PolyBlockLoader failed to load track models", error));
                }
            `,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `trackMetadata: { name: f, author: g, lastModified: v },`,
            tokenEnd: `trackMetadata: { name: f, author: g, lastModified: v },`,
            func: `trackMetadata: ActivePolyModLoader.getMod("${this.modID}").rememberTrackMetadata({ name: f, author: g, lastModified: v, offset: pblOffset, urls: pblUrls }),`,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const s = new Uint8Array(1 + t.length + 1 + n + a.length);`,
            tokenEnd: `const s = new Uint8Array(1 + t.length + 1 + n + a.length);`,
            func: `
                const pblMod = ActivePolyModLoader.getMod("${this.modID}");
                const pblUrls = pblMod.trackUrlsSelected ? pblMod.loadedInEditor : (e.urls || []);
                if (pblUrls.length > 16) throw new Error("PolyBlockLoader supports at most 16 model URLs per track");
                if (pblUrls.length > 0) {
                    pblMod.log("Writing modified track metadata", {
                        name: e.name,
                        modelUrls: pblUrls.length,
                    });
                    const pblOffset = e.offset | 0;
                    const pblEncodedUrls = pblUrls.map((url) => new TextEncoder().encode(url));
                    a.push(129, pblOffset & 255, (pblOffset >>> 8) & 255, (pblOffset >>> 16) & 255, (pblOffset >>> 24) & 255, pblEncodedUrls.length);
                    for (const url of pblEncodedUrls) {
                        if (url.length > 255) throw new Error("PolyBlockLoader model URL exceeds 255 UTF-8 bytes");
                        a.push(url.length, ...url);
                    }
                }
                const s = new Uint8Array(1 + t.length + 1 + n + a.length);
            `,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const t = ce.A.fromExportString(e);`,
            tokenEnd: `const t = ce.A.fromExportString(e);`,
            func: `
                await ActivePolyModLoader.getMod("${this.modID}").preloadTrackModelsFromExportString(e);
                const t = ce.A.fromExportString(e);
            `,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `loadCustomTrack(e) {`,
            tokenEnd: `loadCustomTrack(e) {`,
            func: `async loadCustomTrack(e) {`,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const i = Ul.A.fromExportString(t);`,
            tokenEnd: `const i = Ul.A.fromExportString(t);`,
            func: `
                await ActivePolyModLoader.getMod("${this.modID}").preloadTrackModelsFromExportString(t);
                const i = Ul.A.fromExportString(t);
            `,
        });
        pml.registerGlobalMixin({
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const n = (0, R.gn)(this, au, "f").loadCustomTrack(e);`,
            tokenEnd: `} else t(null);`,
            func: `
                (0, R.gn)(this, au, "f").loadCustomTrack(e).then((n) => {
                    if (null != n) {
                        const { trackMetadata: e, trackData: i, saveTime: r } = n,
                            a = {
                                id: i.getId(),
                                trackMetadata: e,
                                trackData: i,
                                thumbnail: i.createThumbnail(),
                                saveTime: r,
                            };
                        t(a);
                    } else t(null);
                }).catch((error) => {
                    const detail = error instanceof Error ? error.name + ": " + error.message : String(error);
                    console.error("PolyBlockLoader failed to preload saved track models: " + detail, {
                        error,
                        cause: error instanceof Error ? error.cause : undefined,
                        stack: error instanceof Error ? error.stack : undefined,
                    });
                    t(null);
                });
            `,
        });
        pml.registerGlobalMixin({
            type: MixinType.INSERT,
            token: `(0, R.gn)(this, _h, "f").innerHTML = "";`,
            func: `
                const pblInfo = document.querySelector("#ui .menu-ui > .info");
                if (null == pblInfo) throw new Error("PolyBlockLoader could not find the menu info area");
                const pblModelButton = document.createElement("button");
                pblModelButton.className = "button";
                pblModelButton.textContent = "Manage Models";
                pblModelButton.style.display = "block";
                pblModelButton.style.margin = "8px auto";
                pblModelButton.addEventListener("click", () => {
                    const pbl = ActivePolyModLoader.getMod("${this.modID}");
                    (pbl.showBlockList());
                });
                pblInfo.appendChild(pblModelButton);
            `,
        });
    }
    init = (pml) => {
        this.pml = pml;
        this.initVer = 1;
        this.pApi = pml.getMod("pmlapi");
        if (null == this.pApi || null == this.pApi.editorExtras || null == this.pApi.simCommunicator) {
            throw new Error("PolyBlockLoader requires PMLAPI 0.2.2 or newer");
        }
        this.gltfLoader = null;
        this.loaderClass = null;

        this.modelUrls = [];
        this.models = [];
        this.modelLoadPromises = new Map();
        this.registeredCategories = new Map();
        this.registeredBlocks = new Map();
        this.trackUrlsByMetadata = new Map();
        this.loadedInEditor = [];
        this.trackUrlsSelected = false;
        this.blockIds = [];
        this.blockTextIds = [];
        this.simLoadedModels = [];
        this.workerLoadedPartIds = new Set();
        this.graphics = null;
        this.geometryUtils = null;
        this.partMap = null;
        this.simLoadRequestId = 0;
        this.pApi.simCommunicator.registerSimMessageCallback(
            this.pApi.simCommunicator.SimMessage.Init,
            `self.__pblLoadedPartIds = new Set((msg.data.trackParts || []).map((part) => part.id));`,
        );
        this.simLoadMessage = this.pApi.simCommunicator.registerSimMessage("PBLLoadTrackParts");
        this.simLoadAckMessage = this.pApi.simCommunicator.registerSimMessage("PBLTrackPartsLoaded");
        this.pApi.simCommunicator.registerSimMessageCallback(
            this.simLoadMessage,
            `
                console.log("[PBL] Worker received model registration", {
                    requestId: msg.data.requestId,
                    trackParts: msg.data.trackParts.length,
                    blocks: msg.data.newBlocks.length,
                });
                for (const key of Object.keys(msg.data.blockCategories)) {
                    ${this.pApi.ObfNames.Editor.SimCategories}[key] = msg.data.blockCategories[key];
                }
                for (const key of Object.keys(msg.data.blocksEnum)) {
                    ${this.pApi.ObfNames.Editor.SimBlocks}[key] = msg.data.blocksEnum[key];
                }
                for (const block of msg.data.newBlocks) {
                    const blockId = ${this.pApi.ObfNames.Editor.SimBlocks}[block.id];
                    if (${this.pApi.ObfNames.Editor.SimBlockRegister}.some((registered) => registered.id === blockId)) continue;
                    ${this.pApi.ObfNames.Editor.SimBlockRegister}.push(new ${this.pApi.ObfNames.Editor.SimBlockConfig}(
                        block.checksum,
                        ${this.pApi.ObfNames.Editor.SimCategories}[block.categoryId],
                        blockId,
                        [[block.sceneName, block.modelName]],
                        block.colors === ${this.pApi.editorExtras.BlockColors.Environment} ? ${this.pApi.ObfNames.Editor.Color.SimEnvironment} : ${this.pApi.ObfNames.Editor.Color.SimCustom},
                        block.overlapSpace,
                        block.extraSettings && block.extraSettings.specialSettings ? {
                            type: block.extraSettings.specialSettings.type,
                            center: block.extraSettings.specialSettings.center,
                            size: block.extraSettings.specialSettings.size,
                        } : null,
                        block.extraSettings && block.extraSettings.startOffset
                            ? new ${this.pApi.ObfNames.General.SimVector3}(
                                block.extraSettings.startOffset.x,
                                block.extraSettings.startOffset.y,
                                block.extraSettings.startOffset.z,
                            )
                            : null,
                    ));
                    const registeredBlock = ${this.pApi.ObfNames.Editor.SimBlockRegister}[${this.pApi.ObfNames.Editor.SimBlockRegister}.length - 1];
                    if (registeredBlock.detector && registeredBlock.detector.type === ${this.pApi.ObfNames.Editor.SimBoundType}.Checkpoint &&
                        !${this.pApi.ObfNames.Editor.SimCheckpointIdsRegister}.includes(registeredBlock.id)) {
                        ${this.pApi.ObfNames.Editor.SimCheckpointIdsRegister}.push(registeredBlock.id);
                    }
                    if (registeredBlock.startOffset != null &&
                        !${this.pApi.ObfNames.Editor.SimStartIdsRegister}.includes(registeredBlock.id)) {
                        ${this.pApi.ObfNames.Editor.SimStartIdsRegister}.push(registeredBlock.id);
                    }
                }
                ${this.pApi.ObfNames.Editor.SimBlockMap}.clear();
                for (const block of ${this.pApi.ObfNames.Editor.SimBlockRegister}) {
                    if (!${this.pApi.ObfNames.Editor.SimBlockMap}.has(block.id)) {
                        ${this.pApi.ObfNames.Editor.SimBlockMap}.set(block.id, block);
                    }
                }
                self.__pblLoadedPartIds = self.__pblLoadedPartIds || new Set();
                for (const part of msg.data.trackParts) {
                    if (self.__pblLoadedPartIds.has(part.id)) continue;
                    const ptr = t.ccall("malloc", "number", ["number"], [part.vertices.byteLength]);
                    if (typeof ptr !== "number" || ptr === 0) throw new Error("Failed to allocate memory for custom track part vertices");
                    try {
                        t.HEAPF32.set(part.vertices, ptr / 4);
                        t.ccall("addTrackPartConfiguration", "void", ["number", "number", "number", "number", "number", "number", "number", "number", "number", "number", "boolean", "number", "number", "number"], [
                            part.id, ptr, part.vertices.length,
                            part.detector == null ? -1 : part.detector.type,
                            part.detector == null ? 0 : part.detector.center[0],
                            part.detector == null ? 0 : part.detector.center[1],
                            part.detector == null ? 0 : part.detector.center[2],
                            part.detector == null ? 0 : part.detector.size[0],
                            part.detector == null ? 0 : part.detector.size[1],
                            part.detector == null ? 0 : part.detector.size[2],
                            part.startOffset != null,
                            part.startOffset == null ? 0 : part.startOffset[0],
                            part.startOffset == null ? 0 : part.startOffset[1],
                            part.startOffset == null ? 0 : part.startOffset[2],
                        ]);
                    } finally {
                        t.ccall("free", "void", ["number"], [ptr]);
                    }
                    self.__pblLoadedPartIds.add(part.id);
                }
                postMessage({ messageType: ${this.simLoadAckMessage}, requestId: msg.data.requestId });
                console.log("[PBL] Worker registered model physics", {
                    requestId: msg.data.requestId,
                    trackParts: msg.data.trackParts.length,
                });
            `,
        );
        this.pApi.simCommunicator.addEventListener("onmessageout", (event) => {
            if (
                event.payload.messageType !== this.pApi.simCommunicator.SimMessage.Init ||
                this.simLoadedModels.length === 0
            ) {
                return;
            }
            this.log("Simulation worker initialized; reloading registered models", {
                realtime: event.isRealtime,
                main: event.isMainSim,
                models: this.simLoadedModels.length,
            });
            setTimeout(() => {
                this.hotLoadSimWorkerFromUrls(
                    this.simLoadedModels.map((model) => model.url),
                    true,
                ).catch((error) => console.error("PolyBlockLoader failed to initialize simulation worker models", error));
            }, 0);
        });
        this.pApi.editorExtras.addEventListener("enteredtrack", (event) => {
            const urls = this.trackUrlsByMetadata.get(this.trackMetadataKey(event));
            this.loadedInEditor = null == urls ? [] : [...urls];
            this.trackUrlsSelected = true;
            if (null == urls) return;
            this.log("Entered track with modified PBL metadata", {
                name: event.name,
                modelUrls: this.loadedInEditor.length,
            });
            this.hotLoadSimWorkerFromUrls(urls).catch((error) => console.error("PolyBlockLoader failed to load track models", error));
        });

        pml.registerClassMixin("wu.prototype", "init", {
            type: MixinType.INSERT,
            token: `const a = new M.G_z({ vertexColors: !0 });`,
            func: `
                const pbl = ActivePolyModLoader.getMod("${this.modID}");
                pbl.gltfLoader = t;
                pbl.loaderClass = this;
                pbl.graphics = M;
                pbl.geometryUtils = vu;
                pbl.partMap = fu;
            `,
        });
        pml.registerClassMixin("wu.prototype", "getCategoryMesh", {
            type: MixinType.REPLACEBETWEEN,
            tokenStart: `const r = n.colors.get(i);`,
            tokenEnd: `const r = n.colors.get(i);`,
            func: `
                const pbl = ActivePolyModLoader.getMod("${this.modID}");
                const pblCategories = pbl.pml.getFromPolyTrack(pbl.pApi.ObfNames.Editor.CategoriesEnum);
                for (const model of pbl.models) {
                    for (const category in model.categories) {
                        if (e === pblCategories[category]) {
                            const iconId = pbl.pApi.editorExtras.blockNumberFromId(model.categories[category].icon);
                            n = this.getPart(iconId);
                        }
                    }
                }
                const r = n.colors.get(i);
            `,
        });
    }
    hotLoadMain = () => {
        this.modelUrls = [];
        this.blockIds = [];
        this.blockTextIds = [];
        for (const model of this.models) {
            this.registerModelWithApi(model);
            this.modelUrls.push(`${model.url}.glb`);
            for (const block in model.blocks) {
                this.blockTextIds.push(block);
                this.blockIds.push(this.pApi.editorExtras.blockNumberFromId(block));
            }
        }
    }
    hotLoadSimWorkerFromUrls = async (urls, forceReload = false) => {
        this.log("Queueing model registration", {
            modelUrls: urls.length,
            forceReload,
        });
        const previous = this.simLoadQueue || Promise.resolve();
        const current = previous.catch(() => {}).then(async () => {
            const usedModels = await Promise.all(urls.map((modelUrl) => this.loadModelMetadata(modelUrl)));
            this.hotLoadMain();
            await this.hotLoadSimWorker(usedModels, forceReload);
        });
        this.simLoadQueue = current;
        try {
            await current;
        } finally {
            if (this.simLoadQueue === current) this.simLoadQueue = null;
        }
    }
    hotLoadSimWorker = async (usedModels, forceReload = false) => {
        if (usedModels.length === 0) return;
        const blockConfigurations = this.pml.getFromPolyTrack(this.pApi.ObfNames.Editor.BlockRegister);
        if (!Array.isArray(blockConfigurations)) throw new Error("PMLAPI track block configuration list is unavailable");
        for (const model of usedModels) {
            for (const configuration of blockConfigurations) {
                if (!model.blockIds.includes(configuration.id)) continue;
                if (!this.loaderClass.hasPart(configuration.id)) await this.o(configuration);
                if (!this.simLoadedModels.includes(model)) this.simLoadedModels.push(model);
            }
        }
        const modelBlockIds = new Set(usedModels.flatMap((model) => model.blockIds));
        const newPhysicsParts = this.loaderClass.getPhysicsParts().filter(
            (part) => modelBlockIds.has(part.id) && (forceReload || !this.workerLoadedPartIds.has(part.id)),
        );
        if (newPhysicsParts.length === 0) {
            this.log("No new physics parts to register", {
                models: usedModels.length,
                forceReload,
            });
            return;
        }
        const simCommunicator = this.pApi.simCommunicator;
        const workers = [...simCommunicator.AllSims];
        if (workers.length === 0) {
            this.log("No simulation workers are active; registration will retry after worker initialization", {
                models: usedModels.length,
                physicsParts: newPhysicsParts.length,
            });
            return;
        }
        const requestId = ++this.simLoadRequestId;
        this.log("Sending model registration to simulation workers", {
            requestId,
            workers: workers.length,
            models: usedModels.length,
            physicsParts: newPhysicsParts.length,
            forceReload,
        });
        await new Promise((resolve, reject) => {
            const pendingWorkers = new Set(workers);
            const finish = (error) => {
                clearTimeout(timeout);
                simCommunicator.removeEventListener("onmessagein", onMessage);
                if (null != error) {
                    this.log("Simulation worker registration failed", {
                        requestId,
                        error,
                    });
                    reject(error);
                }
                else resolve();
            };
            const onMessage = (event) => {
                const data = event.event.data;
                if (data.messageType !== this.simLoadAckMessage || data.requestId !== requestId) return;
                pendingWorkers.delete(event.event.target);
                this.log("Simulation worker acknowledged model registration", {
                    requestId,
                    pendingWorkers: pendingWorkers.size,
                });
                if (pendingWorkers.size === 0) finish();
            };
            const timeout = setTimeout(
                () => finish(new Error("Timed out waiting for simulation workers to load custom track parts")),
                10000,
            );
            simCommunicator.addEventListener("onmessagein", onMessage);
            try {
                simCommunicator.broadcastMessage({
                    messageType: this.simLoadMessage,
                    requestId,
                    trackParts: newPhysicsParts,
                    blockCategories: this.pml.getFromPolyTrack(this.pApi.ObfNames.Editor.CategoriesEnum),
                    blocksEnum: this.pml.getFromPolyTrack(this.pApi.ObfNames.Editor.BlocksEnum),
                    newBlocks: this.pApi.editorExtras.registeredBlocks.filter((block) =>
                        usedModels.some((model) => Object.prototype.hasOwnProperty.call(model.blocks, block.id)),
                    ),
                });
            } catch (error) {
                finish(error);
            }
        });
        for (const part of newPhysicsParts) this.workerLoadedPartIds.add(part.id);
        this.log("Model registration complete", {
            requestId,
            physicsParts: newPhysicsParts.length,
        });
    }
}

export let polyMod = new PolyBlockLoader();
