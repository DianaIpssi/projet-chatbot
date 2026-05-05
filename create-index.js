require("dotenv").config();

const REQUIRED_ENV = ["PINECONE_API_KEY", "PINECONE_INDEX_NAME"];

// Fonction qui lit et valide la configuration d'environnement.
function readConfig() {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(
      `Variables manquantes dans .env: ${missing.join(", ")}`
    );
  }

  return {
    apiKey: process.env.PINECONE_API_KEY,
    indexName: process.env.PINECONE_INDEX_NAME,
    dimension: Number(process.env.PINECONE_DIMENSION || 1024),
    cloud: process.env.PINECONE_CLOUD || "aws",
    region: process.env.PINECONE_REGION || "us-east-1",
  };
}

// Fonction qui envoie une requete HTTP a l'API Pinecone.
async function pineconeRequest(path, { method = "GET", body, apiKey }) {
  const response = await fetch(`https://api.pinecone.io${path}`, {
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
      `Erreur Pinecone ${response.status} ${response.statusText}: ${details}`
    );
  }

  return response.status === 204 ? null : response.json();
}

// Fonction qui verifie si un index Pinecone existe deja.
async function indexExists(indexName, apiKey) {
  try {
    await pineconeRequest(`/indexes/${indexName}`, { apiKey });
    return true;
  } catch (error) {
    if (String(error.message).includes("404")) return false;
    throw error;
  }
}

// Fonction qui cree l'index Pinecone s'il n'existe pas.
async function createIndex(config) {
  const exists = await indexExists(config.indexName, config.apiKey);
  if (exists) {
    console.log(`Index deja existant: ${config.indexName}`);
    return;
  }

  await pineconeRequest("/indexes", {
    method: "POST",
    apiKey: config.apiKey,
    body: {
      name: config.indexName,
      dimension: config.dimension,
      metric: "cosine",
      spec: {
        serverless: {
          cloud: config.cloud,
          region: config.region,
        },
      },
    },
  });

  console.log(`Index cree: ${config.indexName}`);
}

// Fonction qui lance l'execution principale du script.
async function main() {
  try {
    const config = readConfig();
    await createIndex(config);
    console.log("Etape create-index terminee avec succes.");
  } catch (error) {
    console.error("Echec create-index:", error.message);
    process.exitCode = 1;
  }
}

main();
