/**
 * Widget de collecte de feedback.
 *
 * Web component isole en Shadow DOM : le CSS du widget et celui de
 * l'application hote ne peuvent pas se contaminer, quelle que soit la feuille
 * de style de la page.
 *
 * Installation :
 *
 *   <script src="https://feedback.exemple.com/w.js"
 *           data-app="mon-app"
 *           data-key="pk_live_xxx"
 *           data-version="1.4.2"></script>
 *
 * API programmatique, pour les applications qui preferent leur propre point
 * d'entree :
 *
 *   Feedback.open();
 *   Feedback.identify(userId);
 */
(function () {
    "use strict";

    //
    // Constantes de configuration
    //

    // Nom de la balise du web component. Prefixe pour ne pas heurter celles de l'hote.
    var TAG_NAME = "feedback-widget";

    // Nom sous lequel l'API programmatique est exposee
    var GLOBAL_NAME = "Feedback";

    // Route de soumission cote service
    var SUBMIT_PATH = "/v1/feedback";

    // Attributs lus sur la balise script d'installation
    var ATTR_KEY = "data-key";
    var ATTR_VERSION = "data-version";
    var ATTR_APP = "data-app";
    var ATTR_ENDPOINT = "data-endpoint";
    var ATTR_AUTO_BUTTON = "data-auto-button";

    // Limites imposees par le service, reprises ici pour arreter la saisie avant l'envoi
    var MAX_TITLE_LENGTH = 200;
    var MAX_BODY_LENGTH = 10000;
    var MAX_CONTEXT_LENGTH = 8192;

    // Delai d'affichage du message de succes avant fermeture, en millisecondes
    var SUCCESS_CLOSE_DELAY = 1600;

    // Natures de feedback acceptees par le service
    var TYPE_BUG = "bug";
    var TYPE_IDEA = "idea";

    //
    // Etat du widget
    //

    // Configuration lue au chargement
    var config = null;

    // Reference utilisateur, renseignee par identify()
    var userRef = null;

    // Instance du web component, creee a la premiere ouverture
    var element = null;

    //
    // Lecture de la configuration
    //

    /**
     * Retrouve la balise script ayant charge ce fichier.
     *
     * document.currentScript n'est renseigne que pendant l'execution initiale ;
     * on se rabat sur une recherche par attribut pour les cas de chargement
     * differe.
     *
     * @return {HTMLScriptElement|null} la balise script d'installation
     */
    function findInstallScript() {

        var script = document.currentScript;

        if (script && script.hasAttribute(ATTR_KEY)) {
            // Le script courant porte la cle : c'est bien la balise d'installation

            // On la conserve telle quelle

        } else {
            // Le script courant est absent OU ne porte pas de cle

            // On recherche la premiere balise portant une cle
            script = document.querySelector("script[" + ATTR_KEY + "]");
        }

        return script;
    }

    /**
     * Construit la configuration a partir de la balise script d'installation.
     *
     * @param {HTMLScriptElement|null} script balise d'installation
     * @return {Object|null} la configuration, ou null si l'installation est inexploitable
     */
    function readConfig(script) {

        var readConfiguration = null;

        if (!script) {
            // Aucune balise d'installation n'a ete trouvee

            // Sans balise, il n'y a ni cle ni endpoint : le widget ne peut pas fonctionner
            warn("balise script d'installation introuvable");

        } else {
            // Une balise d'installation a ete trouvee

            var key = script.getAttribute(ATTR_KEY);

            if (!key) {
                // La balise ne porte pas de cle publique

                // La soumission serait rejetee en 401 : autant ne pas afficher le widget
                warn("attribut " + ATTR_KEY + " manquant");

            } else {
                // La balise porte une cle publique

                // On assemble la configuration, l'endpoint valant par defaut l'origine du script

                readConfiguration = {
                    key: key,
                    appName: script.getAttribute(ATTR_APP) || null,
                    version: script.getAttribute(ATTR_VERSION) || "unknown",
                    endpoint: resolveEndpoint(script),
                    autoButton: script.getAttribute(ATTR_AUTO_BUTTON) !== "false"
                };
            }
        }

        return readConfiguration;
    }

    /**
     * Determine l'adresse de base du service.
     *
     * Par defaut celle d'ou le script a ete charge, ce qui couvre le cas ou le
     * widget et l'API sont servis par le meme domaine. data-endpoint permet de
     * les dissocier, par exemple lorsque le widget passe par un CDN.
     *
     * @param {HTMLScriptElement} script balise d'installation
     * @return {string} l'adresse de base, sans barre oblique finale
     */
    function resolveEndpoint(script) {

        var endpoint = script.getAttribute(ATTR_ENDPOINT);

        if (endpoint) {
            // L'installation precise explicitement l'adresse du service

            // On la retient telle quelle

        } else {
            // L'installation ne precise pas d'adresse

            // On deduit l'origine depuis laquelle le script a ete charge
            endpoint = new URL(script.src, window.location.href).origin;
        }

        return endpoint.replace(/\/+$/, "");
    }

    /**
     * Signale un probleme d'installation, sans interrompre la page hote.
     *
     * @param {string} message description du probleme
     */
    function warn(message) {

        // On prefixe pour que le message soit attribuable au widget
        window.console.warn("[feedback-widget] " + message);
    }

    //
    // Contexte technique joint au feedback
    //

    /**
     * Rassemble le contexte technique de la page.
     *
     * Ces informations evitent d'avoir a les redemander a l'utilisateur, qui ne
     * les connait generalement pas.
     *
     * @return {Object} le contexte, borne a la taille acceptee par le service
     */
    function collectContext() {

        var context = {
            url: window.location.href,
            referrer: document.referrer || null,
            userAgent: window.navigator.userAgent,
            language: window.navigator.language,
            viewport: window.innerWidth + "x" + window.innerHeight,
            screen: window.screen.width + "x" + window.screen.height,
            timezone: resolveTimezone()
        };

        return truncateContext(context);
    }

    /**
     * Determine le fuseau horaire du navigateur.
     *
     * @return {string|null} le fuseau, ou null si le navigateur ne l'expose pas
     */
    function resolveTimezone() {

        var timezone = null;

        try {

            // On interroge l'API d'internationalisation
            timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

        } catch (error) {

            // Le navigateur n'expose pas cette information : le champ reste vide
            timezone = null;
        }

        return timezone;
    }

    /**
     * Ramene le contexte sous la taille acceptee par le service.
     *
     * Le service refuse un contexte trop volumineux : mieux vaut envoyer un
     * contexte ampute qu'un feedback rejete.
     *
     * @param {Object} context contexte rassemble
     * @return {Object} le contexte, eventuellement reduit
     */
    function truncateContext(context) {

        var reduced = context;

        if (JSON.stringify(context).length > MAX_CONTEXT_LENGTH) {
            // Le contexte depasse la taille acceptee

            // On ne conserve que les champs indispensables au diagnostic

            reduced = {
                url: String(context.url).slice(0, 500),
                userAgent: String(context.userAgent).slice(0, 500),
                truncated: true
            };

        } else {
            // Le contexte tient dans la taille acceptee

            // On l'envoie tel quel
        }

        return reduced;
    }

    //
    // Envoi au service
    //

    /**
     * Soumet un feedback au service.
     *
     * @param {Object} payload champs saisis par l'utilisateur
     * @return {Promise<Object>} la reference rendue par le service
     */
    function submitFeedback(payload) {

        var body = {
            appVersion: config.version,
            type: payload.type,
            title: payload.title,
            body: payload.body || null,
            userRef: userRef,
            context: collectContext()
        };

        return window.fetch(config.endpoint + SUBMIT_PATH, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + config.key
            },
            body: JSON.stringify(body)
        }).then(readSubmitResponse);
    }

    /**
     * Interprete la reponse du service.
     *
     * @param {Response} response reponse HTTP
     * @return {Promise<Object>} la reference du feedback, ou une erreur portant un message affichable
     */
    function readSubmitResponse(response) {

        return response.json().catch(function () {

            // Une reponse sans corps JSON exploitable ne doit pas masquer le statut HTTP
            return {};

        }).then(function (parsed) {

            var outcome = null;

            if (response.ok) {
                // Le service a accepte le feedback

                // On rend la reference telle quelle
                outcome = parsed;

            } else {
                // Le service a refuse le feedback

                // On leve une erreur portant un message comprehensible par l'utilisateur
                throw new Error(describeFailure(response, parsed));
            }

            return outcome;
        });
    }

    /**
     * Redige le message a afficher apres un refus du service.
     *
     * @param {Response} response reponse HTTP
     * @param {Object} parsed corps de la reponse, eventuellement vide
     * @return {string} un message adresse a l'utilisateur, pas au developpeur
     */
    function describeFailure(response, parsed) {

        var message = null;

        if (response.status === 429) {
            // Le quota de soumission est atteint

            // On invite a reessayer plus tard, sans exposer la mecanique des quotas
            message = "Trop d'envois pour le moment. Merci de reessayer dans quelques minutes.";

        } else if (response.status === 400) {
            // Le service a juge la saisie invalide

            // On restitue le detail, qui designe le champ en cause
            message = describeValidationFailure(parsed);

        } else if (response.status === 401 || response.status === 403) {
            // La cle d'API est absente, inconnue ou inadaptee

            // C'est une erreur d'installation : l'utilisateur n'y peut rien
            message = "Le formulaire de feedback est mal configure. Merci de prevenir le support.";

        } else {
            // Le service est indisponible OU a rencontre une erreur interne

            // On propose de reessayer
            message = "L'envoi a echoue. Merci de reessayer.";
        }

        return message;
    }

    /**
     * Redige le message decrivant une saisie refusee.
     *
     * @param {Object} parsed corps de la reponse
     * @return {string} le detail fourni par le service, ou un message generique
     */
    function describeValidationFailure(parsed) {

        var message = null;

        if (parsed && parsed.details && parsed.details.length > 0) {
            // Le service a precise les champs en cause

            // On affiche le premier detail, suffisant pour corriger
            message = parsed.details[0];

        } else {
            // Le service n'a pas precise de champ

            // On reste generique
            message = "La saisie est invalide.";
        }

        return message;
    }

    //
    // Feuille de style du composant
    //

    /**
     * Rend la feuille de style du widget.
     *
     * Elle vit dans le Shadow DOM : aucune de ces regles ne peut atteindre la
     * page hote, et aucune regle de la page hote ne peut les surcharger.
     *
     * @return {string} la feuille de style
     */
    function renderStyles() {

        return [
            ":host { all: initial; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }",

            ".launcher { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;",
            "  padding: 12px 18px; border: 0; border-radius: 999px; cursor: pointer;",
            "  background: #1f2937; color: #fff; font-size: 14px; font-weight: 600;",
            "  box-shadow: 0 4px 14px rgba(0,0,0,.25); }",
            ".launcher:hover { background: #111827; }",
            ".launcher:focus-visible { outline: 3px solid #60a5fa; outline-offset: 2px; }",

            ".backdrop { position: fixed; inset: 0; z-index: 2147483100;",
            "  background: rgba(17,24,39,.55); display: flex; align-items: center; justify-content: center;",
            "  padding: 16px; }",

            ".panel { width: 100%; max-width: 420px; max-height: 90vh; overflow-y: auto;",
            "  background: #fff; color: #111827; border-radius: 12px; padding: 20px;",
            "  box-shadow: 0 20px 50px rgba(0,0,0,.3); }",

            ".header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }",
            ".title { margin: 0; font-size: 17px; font-weight: 700; }",
            ".close { border: 0; background: transparent; cursor: pointer; font-size: 22px;",
            "  line-height: 1; color: #6b7280; padding: 4px 8px; border-radius: 6px; }",
            ".close:hover { background: #f3f4f6; color: #111827; }",

            ".types { display: flex; gap: 8px; margin-bottom: 14px; }",
            ".type { flex: 1; padding: 10px; border: 1px solid #d1d5db; border-radius: 8px;",
            "  background: #fff; cursor: pointer; font-size: 14px; color: #374151; }",
            ".type[aria-pressed='true'] { border-color: #1f2937; background: #1f2937; color: #fff; }",

            "label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 5px; color: #374151; }",
            "input, textarea { width: 100%; box-sizing: border-box; padding: 9px 11px; font: inherit;",
            "  font-size: 14px; border: 1px solid #d1d5db; border-radius: 8px; background: #fff; color: #111827; }",
            "input:focus, textarea:focus { outline: 2px solid #60a5fa; outline-offset: 0; border-color: #60a5fa; }",
            "textarea { min-height: 110px; resize: vertical; }",
            ".field { margin-bottom: 14px; }",

            ".actions { display: flex; justify-content: flex-end; gap: 8px; }",
            ".submit { padding: 10px 18px; border: 0; border-radius: 8px; cursor: pointer;",
            "  background: #1f2937; color: #fff; font-size: 14px; font-weight: 600; }",
            ".submit:disabled { opacity: .6; cursor: progress; }",

            ".spinner { display: inline-block; width: 13px; height: 13px; margin-right: 8px;",
            "  vertical-align: -2px; border: 2px solid rgba(255,255,255,.4); border-top-color: #fff;",
            "  border-radius: 50%; animation: fw-spin .7s linear infinite; }",
            "@keyframes fw-spin { to { transform: rotate(360deg); } }",

            ".status { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; font-size: 13px; }",
            ".status.error { background: #fee2e2; color: #991b1b; }",
            ".status.success { background: #dcfce7; color: #166534; }",
            ".status.pending { background: #e0f2fe; color: #075985; }",

            ".hidden { display: none !important; }"
        ].join("\n");
    }

    /**
     * Rend le balisage du composant.
     *
     * @return {string} le balisage
     */
    function renderMarkup() {

        return [
            "<button class='launcher' part='launcher' type='button'>Feedback</button>",

            "<div class='backdrop hidden' role='dialog' aria-modal='true' aria-labelledby='fw-title'>",
            "  <div class='panel'>",

            "    <div class='header'>",
            "      <h2 class='title' id='fw-title'>Votre retour</h2>",
            "      <button class='close' type='button' aria-label='Fermer'>&times;</button>",
            "    </div>",

            "    <p class='status hidden' role='status'></p>",

            "    <div class='types' role='group' aria-label='Nature du retour'>",
            "      <button class='type' type='button' data-type='" + TYPE_BUG + "' aria-pressed='true'>Un probleme</button>",
            "      <button class='type' type='button' data-type='" + TYPE_IDEA + "' aria-pressed='false'>Une idee</button>",
            "    </div>",

            "    <div class='field'>",
            "      <label for='fw-subject'>Sujet (facultatif, genere par IA si vide)</label>",
            "      <input id='fw-subject' type='text' maxlength='" + MAX_TITLE_LENGTH + "'",
            "             placeholder='Resumez en quelques mots' />",
            "    </div>",

            "    <div class='field'>",
            "      <label for='fw-detail'>Details</label>",
            "      <textarea id='fw-detail' maxlength='" + MAX_BODY_LENGTH + "'",
            "                placeholder=\"Que s'est-il passe ? Qu'attendiez-vous ?\"></textarea>",
            "    </div>",

            "    <div class='actions'>",
            "      <button class='submit' type='button'>",
            "        <span class='spinner hidden'></span><span class='submit-label'>Envoyer</span>",
            "      </button>",
            "    </div>",

            "  </div>",
            "</div>"
        ].join("\n");
    }

    //
    // Web component
    //

    /**
     * Definit le web component, une seule fois.
     */
    function defineComponent() {

        if (window.customElements.get(TAG_NAME)) {
            // Le composant est deja defini

            // Un second appel a define() leverait une erreur

        } else {
            // Le composant n'est pas encore defini

            // On l'enregistre
            window.customElements.define(TAG_NAME, FeedbackWidgetElement);
        }
    }

    /**
     * Element du widget. Tout son contenu vit dans un Shadow DOM ferme au CSS
     * de la page hote.
     */
    var FeedbackWidgetElement = class extends HTMLElement {

        constructor() {

            super();

            // On isole le contenu du widget de la page hote

            var root = this.attachShadow({mode: "open"});
            var style = document.createElement("style");

            style.textContent = renderStyles();
            root.appendChild(style);

            var container = document.createElement("div");
            container.innerHTML = renderMarkup();
            root.appendChild(container);

            // On memorise les elements manipules et l'etat de saisie

            this.root = root;
            this.selectedType = TYPE_BUG;
            this.lastFocused = null;
            this.closeTimer = null;

            if (config.autoButton) {
                // L'installation souhaite le bouton flottant

                // On le laisse visible

            } else {
                // L'installation fournit son propre point d'entree

                // On masque le bouton flottant : le panneau ne s'ouvrira que par Feedback.open()
                container.querySelector(".launcher").classList.add("hidden");
            }

            this.bindEvents();
        }

        /**
         * Branche les interactions du panneau.
         */
        bindEvents() {

            var widget = this;

            // On ouvre depuis le bouton flottant
            this.query(".launcher").addEventListener("click", function () {
                widget.open();
            });

            // On ferme depuis la croix
            this.query(".close").addEventListener("click", function () {
                widget.close();
            });

            // On ferme en cliquant hors du panneau

            this.query(".backdrop").addEventListener("click", function (event) {

                if (event.target === widget.query(".backdrop")) {
                    // Le clic a porte sur le fond, pas sur le panneau

                    // On ferme
                    widget.close();

                } else {
                    // Le clic a porte a l'interieur du panneau

                    // On ne ferme pas
                }
            });

            // On selectionne la nature du retour

            Array.prototype.forEach.call(this.root.querySelectorAll(".type"), function (button) {

                button.addEventListener("click", function () {
                    widget.selectType(button.getAttribute("data-type"));
                });
            });

            // On envoie
            this.query(".submit").addEventListener("click", function () {
                widget.send();
            });

            // On ferme a la touche Echap

            this.keyListener = function (event) {

                if (event.key === "Escape" && widget.isOpen()) {
                    // La touche Echap a ete pressee ET le panneau est ouvert

                    // On ferme
                    widget.close();

                } else {
                    // Une autre touche a ete pressee OU le panneau est ferme

                    // On ne fait rien
                }
            };

            document.addEventListener("keydown", this.keyListener);
        }

        /**
         * Recherche un element dans le Shadow DOM du widget.
         *
         * @param {string} selector selecteur CSS
         * @return {Element} l'element correspondant
         */
        query(selector) {

            return this.root.querySelector(selector);
        }

        /**
         * Indique si le panneau est ouvert.
         *
         * @return {boolean} true si le panneau est visible
         */
        isOpen() {

            return !this.query(".backdrop").classList.contains("hidden");
        }

        /**
         * Ouvre le panneau et donne le focus au premier champ.
         */
        open() {

            // On memorise le focus courant pour le restituer a la fermeture
            this.lastFocused = document.activeElement;

            this.query(".backdrop").classList.remove("hidden");

            // Le sujet est facultatif (genere par IA au triage si vide) : le focus va aux details
            this.query("#fw-detail").focus();
        }

        /**
         * Ferme le panneau et restitue le focus.
         */
        close() {

            this.query(".backdrop").classList.add("hidden");

            if (this.lastFocused && this.lastFocused.focus) {
                // Un element avait le focus avant l'ouverture

                // On le lui restitue
                this.lastFocused.focus();

            } else {
                // Aucun element exploitable n'avait le focus

                // On laisse le navigateur decider
            }
        }

        /**
         * Retient la nature du retour et met a jour l'affichage.
         *
         * @param {string} type nature choisie
         */
        selectType(type) {

            this.selectedType = type;

            // On reflete la selection sur les deux boutons

            Array.prototype.forEach.call(this.root.querySelectorAll(".type"), function (button) {
                button.setAttribute("aria-pressed", String(button.getAttribute("data-type") === type));
            });
        }

        /**
         * Affiche un message d'etat.
         *
         * @param {string} kind nature du message : pending, success ou error
         * @param {string} message texte a afficher
         */
        showStatus(kind, message) {

            var status = this.query(".status");

            status.textContent = message;
            status.className = "status " + kind;
        }

        /**
         * Efface le message d'etat.
         */
        clearStatus() {

            this.query(".status").className = "status hidden";
        }

        /**
         * Valide la saisie et envoie le feedback.
         */
        send() {

            var widget = this;
            var title = this.query("#fw-subject").value.trim();
            var detail = this.query("#fw-detail").value.trim();

            if (title.length === 0 && detail.length === 0) {
                // Ni sujet ni description : rien a envoyer, rien dont un titre pourrait etre derive

                // On arrete avant l'envoi : le service le refuserait de toute facon

                this.showStatus("error", "Merci de decrire le probleme.");
                this.query("#fw-detail").focus();

            } else {
                // Le sujet et/ou la description sont renseignes

                // On envoie, en signalant l'attente : le service peut mettre plusieurs
                // secondes a repondre lorsqu'il redemarre apres une periode d'inactivite.
                // Un sujet vide est envoye tel quel : le service y substitue lui-meme un
                // titre a generer au triage (SPEC.md §6.2 de feedback-service).

                this.setSending(true);
                this.showStatus("pending", "Envoi en cours...");

                submitFeedback({
                    type: this.selectedType,
                    title: title,
                    body: detail
                }).then(function () {

                    widget.onSendSucceeded();

                }).catch(function (error) {

                    widget.onSendFailed(error);
                });
            }
        }

        /**
         * Traite un envoi accepte par le service.
         */
        onSendSucceeded() {

            var widget = this;

            this.setSending(false);
            this.showStatus("success", "Merci, votre retour a bien ete transmis.");
            this.resetFields();

            // On laisse le message visible un instant avant de fermer

            this.closeTimer = window.setTimeout(function () {

                widget.close();
                widget.clearStatus();

            }, SUCCESS_CLOSE_DELAY);
        }

        /**
         * Traite un envoi refuse par le service.
         *
         * @param {Error} error erreur portant le message a afficher
         */
        onSendFailed(error) {

            // On laisse la saisie en place pour que l'utilisateur puisse reessayer

            this.setSending(false);
            this.showStatus("error", error.message);
        }

        /**
         * Reflete l'envoi en cours sur le bouton.
         *
         * Le service peut mettre plusieurs secondes a repondre lorsqu'il redemarre
         * apres une periode d'inactivite : le spinner anime evite que ce delai soit
         * percu comme un blocage.
         *
         * @param {boolean} sending true pendant l'envoi
         */
        setSending(sending) {

            var submit = this.query(".submit");
            var spinner = this.query(".spinner");
            var label = this.query(".submit-label");

            submit.disabled = sending;
            spinner.classList.toggle("hidden", !sending);
            label.textContent = sending ? "Envoi..." : "Envoyer";
        }

        /**
         * Vide les champs de saisie.
         */
        resetFields() {

            this.query("#fw-subject").value = "";
            this.query("#fw-detail").value = "";
        }

        /**
         * Detache l'ecoute clavier lorsque le widget quitte la page.
         */
        disconnectedCallback() {

            document.removeEventListener("keydown", this.keyListener);
            window.clearTimeout(this.closeTimer);
        }

    };

    //
    // Amorcage
    //

    /**
     * Cree l'element du widget s'il n'existe pas encore.
     *
     * @return {Element|null} l'element, ou null si la configuration est inexploitable
     */
    function ensureElement() {

        if (element) {
            // L'element existe deja

            // On le reutilise

        } else if (!config) {
            // L'element n'existe pas ET la configuration est inexploitable

            // On ne cree rien : l'anomalie a deja ete signalee au chargement

        } else {
            // L'element n'existe pas ET la configuration est exploitable

            // On le cree et on l'attache a la page

            defineComponent();
            element = document.createElement(TAG_NAME);
            document.body.appendChild(element);
        }

        return element;
    }

    /**
     * Installe le widget dans la page.
     */
    function install() {

        config = readConfig(findInstallScript());

        if (!config) {
            // L'installation est inexploitable

            // On n'affiche rien : le probleme a deja ete signale en console

        } else if (config.autoButton) {
            // L'installation est exploitable ET le bouton flottant est souhaite

            // On cree l'element, dont le bouton flottant fait partie
            ensureElement();

        } else {
            // L'installation est exploitable ET le bouton flottant n'est pas souhaite

            // On differe la creation a l'appel de Feedback.open()
        }
    }

    //
    // API programmatique
    //

    window[GLOBAL_NAME] = {

        /**
         * Ouvre le panneau de saisie.
         */
        open: function () {

            var widget = ensureElement();

            if (widget) {
                // Le widget est disponible

                // On ouvre le panneau
                widget.open();

            } else {
                // Le widget n'a pas pu etre cree

                // L'anomalie de configuration a deja ete signalee
            }
        },

        /**
         * Ferme le panneau de saisie.
         */
        close: function () {

            if (element) {
                // Le widget existe

                // On ferme le panneau
                element.close();

            } else {
                // Le widget n'a jamais ete ouvert

                // Il n'y a rien a fermer
            }
        },

        /**
         * Associe les prochains feedbacks a une reference utilisateur.
         *
         * Cette reference est opaque pour le service : c'est a l'application de
         * decider ce qu'elle designe. Ne pas y mettre d'adresse e-mail ni de
         * donnee personnelle.
         *
         * @param {string|null} reference reference utilisateur, ou null pour la retirer
         */
        identify: function (reference) {

            userRef = reference || null;
        }

    };

    //
    // Installation au chargement de la page
    //

    if (document.readyState === "loading") {
        // Le document est encore en cours d'analyse

        // On attend que le body existe pour y attacher le widget
        document.addEventListener("DOMContentLoaded", install);

    } else {
        // Le document est deja analyse

        // On installe immediatement
        install();
    }

})();
