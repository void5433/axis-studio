import * as THREE from 'three';

export class GLTFExporter {
    parse(input, onDone, onError, options = {}) {
        try {
            const binary = options.binary !== undefined ? options.binary : true;
            const nodes = [];
            const meshes = [];
            const materials = [];
            const accessors = [];
            const bufferViews = [];
            const binChunks = [];
            let byteOffset = 0;

            const matMap = new Map();

            const align4 = (n) => (4 - (n % 4)) % 4;

            const pushBuffer = (typedArray, target) => {
                const raw = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
                const pad = align4(raw.byteLength);
                const viewIndex = bufferViews.length;
                bufferViews.push({
                    buffer: 0,
                    byteOffset,
                    byteLength: raw.byteLength,
                    ...(target ? { target } : {})
                });
                binChunks.push(raw);
                byteOffset += raw.byteLength;
                if (pad > 0) {
                    binChunks.push(new Uint8Array(pad));
                    byteOffset += pad;
                }
                return viewIndex;
            };

            const getMaterialIndex = (mat) => {
                const m = Array.isArray(mat) ? mat[0] : mat;
                if (!m) return 0;
                if (matMap.has(m.uuid)) return matMap.get(m.uuid);

                const col = m.color ? m.color.clone().convertSRGBToLinear() : new THREE.Color(0.8, 0.8, 0.8);
                const em = m.emissive ? m.emissive.clone().convertSRGBToLinear() : new THREE.Color(0, 0, 0);
                const emInt = m.emissiveIntensity !== undefined ? m.emissiveIntensity : 1.0;

                const gltfMat = {
                    name: m.name || `Mat_${materials.length}`,
                    pbrMetallicRoughness: {
                        baseColorFactor: [col.r, col.g, col.b, m.opacity !== undefined ? m.opacity : 1.0],
                        metallicFactor: m.metalness !== undefined ? m.metalness : 0.1,
                        roughnessFactor: m.roughness !== undefined ? m.roughness : 0.7
                    }
                };
                if (em.r > 0 || em.g > 0 || em.b > 0) {
                    gltfMat.emissiveFactor = [
                        Math.min(1, em.r * emInt),
                        Math.min(1, em.g * emInt),
                        Math.min(1, em.b * emInt)
                    ];
                }
                if (m.transparent && m.opacity < 1.0) {
                    gltfMat.alphaMode = 'BLEND';
                }
                if (m.side === THREE.DoubleSide) {
                    gltfMat.doubleSided = true;
                }

                const idx = materials.length;
                materials.push(gltfMat);
                matMap.set(m.uuid, idx);
                return idx;
            };

            const rootChildren = [];
            const rootObjects = Array.isArray(input) ? input : [input];

            const processObject = (obj) => {
                if (!obj.visible) return null;
                if (obj.userData && (obj.userData.isHelper || obj.userData.isGizmo)) return null;

                const childIndices = [];
                if (obj.children) {
                    for (const ch of obj.children) {
                        const cIdx = processObject(ch);
                        if (cIdx !== null) childIndices.push(cIdx);
                    }
                }

                let meshIndex = undefined;
                if (obj.isMesh && obj.geometry) {
                    const geo = obj.geometry;
                    const posAttr = geo.attributes.position;
                    if (posAttr && posAttr.count > 0) {
                        const posArray = new Float32Array(posAttr.count * 3);
                        let minX = Infinity, minY = Infinity, minZ = Infinity;
                        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

                        for (let i = 0; i < posAttr.count; i++) {
                            const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
                            posArray[i * 3] = x; posArray[i * 3 + 1] = y; posArray[i * 3 + 2] = z;
                            if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
                            if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
                        }

                        const posView = pushBuffer(posArray, 34962);
                        const posAcc = accessors.length;
                        accessors.push({
                            bufferView: posView,
                            componentType: 5126,
                            count: posAttr.count,
                            type: 'VEC3',
                            min: [minX, minY, minZ],
                            max: [maxX, maxY, maxZ]
                        });

                        const attributes = { POSITION: posAcc };

                        const normAttr = geo.attributes.normal;
                        if (normAttr) {
                            const normArray = new Float32Array(normAttr.count * 3);
                            for (let i = 0; i < normAttr.count; i++) {
                                normArray[i * 3] = normAttr.getX(i);
                                normArray[i * 3 + 1] = normAttr.getY(i);
                                normArray[i * 3 + 2] = normAttr.getZ(i);
                            }
                            const normView = pushBuffer(normArray, 34962);
                            const normAcc = accessors.length;
                            accessors.push({ bufferView: normView, componentType: 5126, count: normAttr.count, type: 'VEC3' });
                            attributes.NORMAL = normAcc;
                        }

                        const primitive = { attributes, material: getMaterialIndex(obj.material) };

                        if (geo.index) {
                            const idxAttr = geo.index;
                            const useUint32 = posAttr.count > 65535;
                            const idxArray = useUint32 ? new Uint32Array(idxAttr.count) : new Uint16Array(idxAttr.count);
                            for (let i = 0; i < idxAttr.count; i++) idxArray[i] = idxAttr.getX(i);
                            const idxView = pushBuffer(idxArray, 34963);
                            const idxAcc = accessors.length;
                            accessors.push({
                                bufferView: idxView,
                                componentType: useUint32 ? 5125 : 5123,
                                count: idxAttr.count,
                                type: 'SCALAR'
                            });
                            primitive.indices = idxAcc;
                        }

                        meshIndex = meshes.length;
                        meshes.push({ name: obj.name || `Mesh_${meshIndex}`, primitives: [primitive] });
                    }
                }

                if (meshIndex === undefined && childIndices.length === 0) return null;

                const node = { name: obj.name || `Node_${nodes.length}` };
                if (meshIndex !== undefined) node.mesh = meshIndex;
                if (childIndices.length > 0) node.children = childIndices;

                node.translation = [obj.position.x, obj.position.y, obj.position.z];
                node.rotation = [obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w];
                node.scale = [obj.scale.x, obj.scale.y, obj.scale.z];

                const nodeIndex = nodes.length;
                nodes.push(node);
                return nodeIndex;
            };

            for (const r of rootObjects) {
                const idx = processObject(r);
                if (idx !== null) rootChildren.push(idx);
            }

            if (materials.length === 0) {
                materials.push({ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0.1, roughnessFactor: 0.7 } });
            }

            const gltf = {
                asset: { version: '2.0', generator: 'AXIS Studio v2.0 GLTFExporter' },
                scene: 0,
                scenes: [{ name: 'AXIS_Level', nodes: rootChildren }],
                nodes,
                meshes,
                materials,
                accessors,
                bufferViews,
                buffers: [{ byteLength: byteOffset }]
            };

            if (!binary) {
                if (onDone) onDone(gltf);
                return;
            }

            const encoder = new TextEncoder();
            const jsonBytesRaw = encoder.encode(JSON.stringify(gltf));
            const jsonPad = align4(jsonBytesRaw.byteLength);
            const jsonChunkLen = jsonBytesRaw.byteLength + jsonPad;
            const binChunkLen = byteOffset;
            const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;

            const glb = new ArrayBuffer(totalLen);
            const dv = new DataView(glb);
            const u8 = new Uint8Array(glb);

            // Header
            dv.setUint32(0, 0x46546C67, true); // 'glTF'
            dv.setUint32(4, 2, true);          // version 2
            dv.setUint32(8, totalLen, true);

            // JSON Chunk
            dv.setUint32(12, jsonChunkLen, true);
            dv.setUint32(16, 0x4E4F534A, true); // 'JSON'
            u8.set(jsonBytesRaw, 20);
            for (let i = 0; i < jsonPad; i++) u8[20 + jsonBytesRaw.byteLength + i] = 0x20;

            // BIN Chunk
            const binHeaderOffset = 20 + jsonChunkLen;
            dv.setUint32(binHeaderOffset, binChunkLen, true);
            dv.setUint32(binHeaderOffset + 4, 0x004E4942, true); // 'BIN\0'

            let writePos = binHeaderOffset + 8;
            for (const chunk of binChunks) {
                u8.set(chunk, writePos);
                writePos += chunk.byteLength;
            }

            if (onDone) onDone(glb);
        } catch (err) {
            if (onError) onError(err);
            else console.error(err);
        }
    }
}