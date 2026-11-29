# Common nodetto_edit Operations

Pass these JSON arrays in the `stdin` parameter of `nodetto_edit` with `args: ["diagram.jsonl", "--ops", "-"]`:

## Add a page and elements
```json
[
  { "op": "add-page", "id": "p1", "name": "Overview", "kind": "freeform" },
  {
    "op": "add",
    "id": "n1",
    "page": "p1",
    "type": "geo",
    "semantic": { "kind": "rect", "label": "API Gateway" },
    "visual": { "x": 80, "y": 80, "width": 180, "height": 72 }
  },
  {
    "op": "add",
    "id": "n2",
    "page": "p1",
    "type": "geo",
    "semantic": { "kind": "rect", "label": "Auth Service" },
    "visual": { "x": 360, "y": 80, "width": 180, "height": 72 }
  },
  {
    "op": "add",
    "id": "e1",
    "page": "p1",
    "type": "edge.generic",
    "semantic": { "from": "n1", "to": "n2", "label": "verify" }
  }
]
```

## Move or update elements
```json
[
  { "op": "move", "id": "n2", "x": 380, "y": 100 },
  { "op": "update", "id": "n1", "semantic": { "label": "Edge Gateway" } }
]
```

Run `nodetto_help` with `args: ["edit"]` for the full operation schema.
