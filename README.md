# Projet Final - Chatbot Assistant Recrutement Tech (RAG)

## 1) Objectif du projet

Ce projet met en place une pipeline RAG complete en Node.js.
Le chatbot doit repondre aux questions d'un candidat a partir d'un corpus de documents RH/technique, citer ses sources, et repondre qu'il ne trouve pas l'information si la question est hors corpus.

Technologies utilisees :
- Mistral API (embeddings + generation)
- Pinecone (base vectorielle)
- Node.js (scripts d'orchestration)

## 2) Structure du projet

- `create-index.js` : creation/verifications de l'index Pinecone
- `embed-documents.js` : lecture des fichiers, chunking, embeddings, indexation des vecteurs
- `rag-pipeline.js` : recherche de contexte + generation de la reponse finale
- `.env.example` : modele de variables d'environnement
- `documents/` : corpus fourni (4 fichiers texte)

## 3) Prerequis

- Node.js 18+ (ou version plus recente)
- Un compte Mistral avec une cle API
- Un compte Pinecone avec une cle API

## 4) Installation

Depuis le dossier du projet :

```bash
npm install
```

## 5) Configuration

1. Copier le fichier d'exemple :

```bash
cp .env.example .env
```

2. Renseigner les cles API dans `.env` :
- `MISTRAL_API_KEY`
- `PINECONE_API_KEY`

3. Garder les parametres par defaut (recommandes pour le projet) :
- `PINECONE_INDEX_NAME=chatbot-recrutement-tech`
- `PINECONE_CLOUD=aws`
- `PINECONE_REGION=us-east-1`
- `PINECONE_DIMENSION=1024`

## 6) Pipeline d'execution (ordre obligatoire)

### Etape A - Creer l'index Pinecone

```bash
node create-index.js
```

Resultat attendu :
- `Index cree: chatbot-recrutement-tech`
ou
- `Index deja existant: chatbot-recrutement-tech`

### Etape B - Indexer les documents du corpus

```bash
node embed-documents.js
```

Resultat attendu :
- Affichage des batches indexes
- `Termine. Total vecteurs indexes: ...`

### Etape C - Poser une question au chatbot

```bash
node rag-pipeline.js "Y a-t-il du teletravail ?"
```

Resultat attendu :
- Une reponse pertinente
- `Source(s): ...`

## 7) Corpus utilise

Les documents sont dans `documents/` :
- `fiche_poste.txt`
- `guide_entretien.txt`
- `faq_rh.txt`
- `competences_tech.txt`

## 8) Comportement attendu du chatbot

- Repond uniquement a partir des documents fournis
- Affiche les sources des extraits utilises
- Si la question est hors contexte, repond exactement :

`Je ne trouve pas cette information dans les documents fournis.`

## 9) Scenarios de test conseilles

### Test 1 - Question dans le corpus

```bash
node rag-pipeline.js "Quelle est la fourchette de salaire pour Bac+3 ?"
```

Attendu :
- Reponse correcte
- Source `faq_rh.txt`

### Test 2 - Question hors corpus

```bash
node rag-pipeline.js "Quel est le nom du CEO de l'entreprise ?"
```

Attendu :
- `Je ne trouve pas cette information dans les documents fournis.`

### Test 3 - Missions du poste

```bash
node rag-pipeline.js "Quelles sont les missions principales du poste ?"
```

Attendu :
- Reponse correcte
- Source `fiche_poste.txt`



