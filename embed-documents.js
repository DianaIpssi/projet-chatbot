require("dotenv").config();
const fs = require("node:fs/promises");
const path = require("node:path");

const REQUIRED_ENV = [
  "MISTRAL_API_KEY",
  "PINECONE_API_KEY",
  "PINECONE_INDEX_NAME",
];

// Fonction qui lit et valide la configuration d'environnement.
function getConfig() {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`Variables manquantes dans .env: ${missing.join(", ")}`);
  }

  return {
    mistralApiKey: process.env.MISTRAL_API_KEY,
    pineconeApiKey: process.env.PINECONE_API_KEY,
    indexName: process.env.PINECONE_INDEX_NAME,
    embedModel: process.env.MISTRAL_EMBED_MODEL || "mistral-embed",
    chunkSizeWords: Number(process.env.CHUNK_SIZE_WORDS || 180),
    overlapWords: Number(process.env.CHUNK_OVERLAP_WORDS || 30),
  };
}

// Fonction qui appelle l'API de controle Pinecone.
async function pineconeControlRequest(pathname, { method = "GET", apiKey, body }) {
  const response = await fetch(`https://api.pinecone.io${pathname}`, {
    method,
    headers: {
      "Api-Key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Erreur Pinecone (control) ${response.status} ${response.statusText}: ${details}`
    );
  }

  return response.json();
}

// Fonction qui appelle l'API data plane Pinecone.
async function pineconeDataRequest(host, pathname, { method = "POST", apiKey, body }) {
  const response = await fetch(`https://${host}${pathname}`, {
    method,
    headers: {
      "Api-Key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Erreur Pinecone (data) ${response.status} ${response.statusText}: ${details}`
    );
  }

  return response.status === 204 ? null : response.json();
}

// Fonction qui recupere l'hote de l'index Pinecone.
async function getPineconeHost(indexName, apiKey) {
  const indexDetails = await pineconeControlRequest(`/indexes/${indexName}`, {
    apiKey,
  });
  if (!indexDetails.host) {
    throw new Error("Host Pinecone introuvable pour l'index.");
  }
  return indexDetails.host;
}

// Fonction qui decoupe un texte en chunks avec chevauchement.
function chunkText(text, chunkSizeWords, overlapWords) {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks = [];
  const step = Math.max(chunkSizeWords - overlapWords, 1);

  for (let i = 0; i < words.length; i += step) {
    const chunkWords = words.slice(i, i + chunkSizeWords);
    if (!chunkWords.length) break;
    chunks.push(chunkWords.join(" "));
    if (i + chunkSizeWords >= words.length) break;
  }

  return chunks;
}

// Fonction qui genere les embeddings des textes via Mistral.
async function getEmbeddings({ texts, model, apiKey }) {
  const response = await fetch("https://api.mistral.ai/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model,
      input: texts,
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Erreur Mistral embeddings ${response.status} ${response.statusText}: ${details}`
    );
  }

  const payload = await response.json();
  return payload.data.map((item) => item.embedding);
}

// Fonction qui nettoie un identifiant pour Pinecone.
function sanitizeId(value) {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

// Fonction qui lit tous les documents texte du corpus.
async function readDocuments() {
  const documentsDir = path.join(process.cwd(), "documents");
  const files = await fs.readdir(documentsDir);
  const txtFiles = files.filter((file) => file.endsWith(".txt"));
  if (!txtFiles.length) {
    throw new Error("Aucun fichier .txt trouve dans documents/.");
  }

  const documents = await Promise.all(
    txtFiles.map(async (fileName) => {
      const fullPath = path.join(documentsDir, fileName);
      const content = await fs.readFile(fullPath, "utf-8");
      return { fileName, content };
    })
  );

  return documents;
}

// Fonction qui lance l'indexation complete des documents.
async function main() {
  try {
    const config = getConfig();
    const pineconeHost = await getPineconeHost(config.indexName, config.pineconeApiKey);
    const documents = await readDocuments();

    const allChunks = [];
    for (const doc of documents) {
      const chunks = chunkText(
        doc.content,
        config.chunkSizeWords,
        config.overlapWords
      );

      chunks.forEach((chunkTextValue, i) => {
        allChunks.push({
          id: sanitizeId(`${doc.fileName}_${i + 1}`),
          text: chunkTextValue,
          source: doc.fileName,
          chunkIndex: i + 1,
        });
      });
    }

    if (!allChunks.length) {
      throw new Error("Aucun chunk genere. Verifiez vos documents.");
    }

    const batchSize = 20;
    let insertedCount = 0;

    for (let i = 0; i < allChunks.length; i += batchSize) {
      const batch = allChunks.slice(i, i + batchSize);
      const embeddings = await getEmbeddings({
        texts: batch.map((item) => item.text),
        model: config.embedModel,
        apiKey: config.mistralApiKey,
      });

      const vectors = batch.map((item, idx) => ({
        id: item.id,
        values: embeddings[idx],
        metadata: {
          source: item.source,
          text: item.text,
          chunkIndex: item.chunkIndex,
        },
      }));

      await pineconeDataRequest(pineconeHost, "/vectors/upsert", {
        method: "POST",
        apiKey: config.pineconeApiKey,
        body: {
          vectors,
          namespace: "",
        },
      });

      insertedCount += vectors.length;
      console.log(
        `Batch ${Math.floor(i / batchSize) + 1}: ${vectors.length} vecteurs indexes`
      );
    }

    console.log(`Termine. Total vecteurs indexes: ${insertedCount}`);
  } catch (error) {
    console.error("Echec embed-documents:", error.message);
    process.exitCode = 1;
  }
}

main();
