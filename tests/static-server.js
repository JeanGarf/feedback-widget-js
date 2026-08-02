/**
 * Serveur statique minimal pour les tests.
 *
 * Sert le depot tel quel, sans dependance : les tests ont besoin d'une origine
 * http pour que le widget se comporte comme en production.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

// Racine servie : la racine du depot
const ROOT = path.resolve(__dirname, "..");

// Types de contenu des seuls fichiers que les tests demandent
const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8"
};

const port = Number(process.argv[2] || 4173);

http.createServer(function (request, response) {

    // On resout le chemin demande a l'interieur de la racine servie

    const requested = decodeURIComponent(request.url.split("?")[0]);
    const filePath = path.join(ROOT, requested);

    if (!filePath.startsWith(ROOT)) {
        // Le chemin demande sort de la racine servie

        // On refuse, pour ne pas exposer le systeme de fichiers

        response.writeHead(403);
        response.end("Forbidden");

    } else {
        // Le chemin demande reste dans la racine servie

        // On sert le fichier s'il existe

        fs.readFile(filePath, function (error, content) {

            if (error) {
                // Le fichier est introuvable ou illisible

                response.writeHead(404);
                response.end("Not found");

            } else {
                // Le fichier a ete lu

                response.writeHead(200, {
                    "Content-Type": CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream"
                });
                response.end(content);
            }
        });
    }

}).listen(port, "127.0.0.1", function () {

    process.stdout.write("Serveur statique de test sur http://127.0.0.1:" + port + "\n");
});
