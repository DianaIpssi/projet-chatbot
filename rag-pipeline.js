require("dotenv").config();

const REQUIRED_ENV = [
  "MISTRAL_API_KEY",
  "PINECONE_API_KEY",
  "PINECONE_INDEX_NAME",
];

const OUT_OF_SCOPE_MESSAGE =
  "Je ne trouve pas cette information dans les documents fournis.";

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
    chatModel: process.env.MISTRAL_CHAT_MODEL || "mistral-small-latest",
    topK: Number(process.env.TOP_K || 5),
    minScore: Number(process.env.MIN_SCORE || 0.45),
    maxTokens: Number(process.env.MAX_TOKENS || 300),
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

// Fonction qui cree l'embedding de la question utilisateur.
async function getEmbedding(question, config) {
  const response = await fetch("https://api.mistral.ai/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.mistralApiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model: config.embedModel,
      input: [question],
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Erreur Mistral embeddings ${response.status} ${response.statusText}: ${details}`
    );
  }

  const payload = await response.json();
  return payload.data[0].embedding;
}

// Fonction qui recupere le contexte pertinent depuis Pinecone.
async function retrieveContext(question, config) {
  const host = await getPineconeHost(config.indexName, config.pineconeApiKey);
  const questionEmbedding = await getEmbedding(question, config);

  const queryResult = await pineconeDataRequest(host, "/query", {
    method: "POST",
    apiKey: config.pineconeApiKey,
    body: {
      vector: questionEmbedding,
      topK: config.topK,
      includeMetadata: true,
      namespace: "",
    },
  });

  const matches = (queryResult.matches || []).filter(
    (match) => Number(match.score || 0) >= config.minScore
  );

  const sources = [...new Set(matches.map((match) => match.metadata?.source).filter(Boolean))];
  const context = matches
    .map((match, i) => {
      const source = match.metadata?.source || "source-inconnue";
      const text = match.metadata?.text || "";
      return `[Extrait ${i + 1} - ${source}]\n${text}`;
    })
    .join("\n\n");

  return { context, sources };
}

// Fonction qui genere la reponse finale avec Mistral.
async function generateCompletion(question, context, config) {
  if (!context.trim()) {
    return OUT_OF_SCOPE_MESSAGE;
  }

  const systemPrompt = [
    "Tu es un assistant recrutement tech.",
    "Tu reponds UNIQUEMENT avec les informations presentes dans le contexte fourni.",
    `Si l'information n'est pas dans le contexte, reponds exactement : "${OUT_OF_SCOPE_MESSAGE}"`,
    "Reponse courte et claire en francais.",
  ].join(" ");

  const userPrompt = `Question: ${question}\n\nContexte:\n${context}`;

  const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.mistralApiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model: config.chatModel,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_tokens: config.maxTokens,
      temperature: 0.2,
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Erreur Mistral chat ${response.status} ${response.statusText}: ${details}`
    );
  }

  const payload = await response.json();
  return payload.choices?.[0]?.message?.content?.trim() || OUT_OF_SCOPE_MESSAGE;
}

// Fonction qui lit la question depuis les arguments CLI.
function getQuestionFromArgs() {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) {
    throw new Error(
      'Question manquante. Exemple: node rag-pipeline.js "Y a-t-il du teletravail ?"'
    );
  }
  return question;
}

// Fonction qui lance le flux complet de question-reponse RAG.
async function main() {
  try {
    const question = getQuestionFromArgs();
    const config = getConfig();

    const { context, sources } = await retrieveContext(question, config);
    const answer = await generateCompletion(question, context, config);

    console.log("\nQuestion:");
    console.log(question);
    console.log("\nReponse:");
    console.log(answer);

    if (sources.length) {
      console.log(`\nSource(s): ${sources.join(", ")}`);
    }
  } catch (error) {
    console.error("Echec rag-pipeline:", error.message);
    process.exitCode = 1;
  }
}

main();
