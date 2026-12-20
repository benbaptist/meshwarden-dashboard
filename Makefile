VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)

.PHONY: build web run test proto docker

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o bin/meshwarden-dashboard ./cmd/meshwarden-dashboard

# The PWA source lives in html/; web/dist is the built copy embedded into the
# binary. The directory is replaced rather than merged so deleted or renamed
# files don't linger.
web:
	rm -rf web/dist
	mkdir -p web/dist
	cp -R html/. web/dist/

run:
	go run ./cmd/meshwarden-dashboard

test:
	go vet ./...
	go test -race ./...

proto:
	bash scripts/gen_protos.sh

docker:
	docker build --build-arg VERSION=$(VERSION) -t meshwarden-dashboard:$(VERSION) .
