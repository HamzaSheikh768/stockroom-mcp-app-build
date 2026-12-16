import { loadApprovedDocuments } from "./policy-source.ts";
import { embedCatalog, replacePolicy } from "./policy-loader.ts";
import { retrievalTargets, terminalEmbedder } from "./retrieval-targets.ts";
import { DbCommandError } from "./database.ts";
import { EmbeddingError } from "../src/embeddings.ts";

try {
  const documents = await loadApprovedDocuments();
  const routes = retrievalTargets("owner");
  const embedder = terminalEmbedder();
  for (const route of routes) {
    for (const document of documents.filter(({ company }) => company === route.company)) {
      const revision = await replacePolicy(route, document, embedder);
      console.info(`${route.company} fixture (${route.tier} database): ${document.documentId} loaded as revision ${revision}.`);
    }
    console.info(`${route.company}: embedded ${await embedCatalog(route, embedder)} catalog descriptions.`);
  }
} catch (error) {
  if (error instanceof EmbeddingError || error instanceof DbCommandError) console.error(error.message);
  console.error("Embedding stopped. Verify the approved manifest, Step 10 database guards, migrations, and Workers AI credentials. Previously committed revisions remain intact.");
  process.exitCode = 1;
}

