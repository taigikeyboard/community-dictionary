.PHONY: help setup hooks test validate compile build preview ci worker-setup worker-dev check-hanji preview-mock import-batch graphql-check tts-start tts-stop tts-upload

ARGS ?=

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-14s %s\n", $$1, $$2}'

setup: ## Fetch the taigi-converter submodule
	git submodule update --init --recursive
	$(MAKE) hooks

hooks: ## Block commits that stage a secret (gitleaks pre-commit hook)
	git config core.hooksPath .githooks

test: ## Run unit tests
	npm test

validate: ## Check every entry (ARGS="--base X --head Y")
	node scripts/validate.js $(ARGS)

graphql-check: ## Send the Worker's GraphQL queries to the live repository (needs gh)
	node scripts/graphql-check.js

compile: ## Compile entries
	node scripts/compile.js

build: ## Build the site into dist/
	node scripts/build-site.js

preview: build ## Build, then serve dist/ at http://127.0.0.1:8000
	node scripts/serve.js

ci: test validate build ## Same gates as the Pages and validate workflows
	node scripts/size-budget.js

worker-setup: ## Install wrangler for the submission Worker
	npm ci --prefix worker

worker-dev: ## Run the Worker locally at http://127.0.0.1:8787 (needs worker/.dev.vars)
	npm run dev --prefix worker

import-batch: ## Write entries from a 大批提交 issue CSV (ISSUE=12, or CSV=file LOGIN=octocat)
	node scripts/import-batch.js $(if $(ISSUE),--issue $(ISSUE),--csv $(CSV) --login $(LOGIN))

check-hanji: ## Check the Taiwanese UI text's Hanji against 教典 (ODS=other export; default sources/kautian/kautian.ods)
	node scripts/check-hanji.js $(or $(ODS),sources/kautian/kautian.ods)

preview-mock: build ## Preview with a local fake Worker and fake GitHub: sign-in, 我的提交, 修改 (nothing is sent)
	node scripts/mock-worker.js

tts-start: ## Synthesize word audio until stopped (SHARE=8h / 300 to limit; resumes where it left off)
	scripts/tts/batch.sh $(or $(SHARE),99999)

tts-stop: ## Stop a running synthesis, then upload and push what it made
	-pkill -f scripts/tts/batch.sh; pkill -f omnivoice_taigi.py
	$(MAKE) tts-upload

tts-upload: ## Upload synthesized audio and push the manifest, no new synthesis
	scripts/tts/batch.sh 0
