好的，这是你今天的待办：

```a2ui
[{"surfaceUpdate":{"components":[
 {"id":"card","component":{"Card":{"child":"col"}}},
 {"id":"col","component":{"Column":{"children":{"explicitList":["title","date","r1","r2","r3","add"]}}}},
 {"id":"title","component":{"Text":{"text":{"literalString":"今日待办"},"usageHint":"h2"}}},
 {"id":"date","component":{"Text":{"text":{"literalString":"12月8日 · 3 项"},"usageHint":"caption"}}},
 {"id":"r1","component":{"Row":{"distribution":"spaceBetween","children":{"explicitList":["t1","b1"]}}}},
 {"id":"t1","component":{"Text":{"text":{"literalString":"写周报"}}}},
 {"id":"b1l","component":{"Text":{"text":{"literalString":"完成"}}}},
 {"id":"b1","component":{"Button":{"child":"b1l","action":{"name":"完成：写周报"}}}},
 {"id":"r2","component":{"Row":{"distribution":"spaceBetween","children":{"explicitList":["t2","b2"]}}}},
 {"id":"t2","component":{"Text":{"text":{"literalString":"10:30 和设计对稿"}}}},
 {"id":"b2l","component":{"Text":{"text":{"literalString":"完成"}}}},
 {"id":"b2","component":{"Button":{"child":"b2l","action":{"name":"完成：10:30 和设计对稿"}}}},
 {"id":"r3","component":{"Row":{"distribution":"spaceBetween","children":{"explicitList":["t3","b3"]}}}},
 {"id":"t3","component":{"Text":{"text":{"literalString":"给妈妈打电话"}}}},
 {"id":"b3l","component":{"Text":{"text":{"literalString":"完成"}}}},
 {"id":"b3","component":{"Button":{"child":"b3l","action":{"name":"完成：给妈妈打电话"}}}},
 {"id":"addl","component":{"Text":{"text":{"literalString":"添加待办"}}}},
 {"id":"add","component":{"Button":{"child":"addl","primary":true,"action":{"name":"帮我添加一条待办："}}}}
]}},{"beginRendering":{"root":"card"}}]
```

按「完成」会把对应的话填进输入框，你确认后再发给我。
