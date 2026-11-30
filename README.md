# Robotik & YZ Bülteni / Robotics & AI Digest

**TR:** Haftalık robotik ve yapay zekâ haber bülteni. Haberler kaynaklardan otomatik toplanır, bir VLM ile süzülüp Türkçe ve İngilizce özetlenir, her Pazartesi 08:30'da tek sayı olarak yayımlanır.

**EN:** A weekly robotics and AI news digest. Stories are collected automatically, filtered and summarized in Turkish and English by a VLM, and published as one issue every Monday at 08:30.

---

## Türkçe

**Nasıl çalışır**
1. Saatte bir RSS ve API kaynaklarına bakılır (`feeds.json`), yeni haberler veritabanına kaydedilir.
2. Arka planda VLM her haberi okur, ilgisizleri eler, ilgililer için başlık, özet, maddeler ve terim açıklamaları yazar.
3. Her Pazartesi geçen haftanın haberleri yayımlanır: Araştırmalar, Sektörden gelişmeler, Türkiye'den.

**Kurulum** (Node.js 22.13+, ek paket gerekmez)
```bash
cp .env.example .env     # VLM_URL, VLM_API_KEY, VLM_MODEL değerlerini doldur
node vlm-test.js         # VLM bağlantısını dene
node server.js           # http://localhost:3000
```

**Komutlar:** `node weekly.js --status` (durum) · `node weekly.js --force` (bu haftanın sayısını yeniden oluştur)

## English

**How it works**
1. Every hour, RSS and API sources (`feeds.json`) are checked and new stories are saved to the database.
2. In the background, a VLM reads each story, drops irrelevant ones, and writes a title, summary, key points and term explanations for the rest.
3. Every Monday, last week's stories are published in three sections: Research, Industry news, From Türkiye.

**Setup** (Node.js 22.13+, no dependencies)
```bash
cp .env.example .env     # fill in VLM_URL, VLM_API_KEY, VLM_MODEL
node vlm-test.js         # test the VLM connection
node server.js           # http://localhost:3000
```

**Commands:** `node weekly.js --status` (status) · `node weekly.js --force` (rebuild this week's issue)

---

> `.env` ve `data/` repoya eklenmez. / `.env` and `data/` are not committed.
