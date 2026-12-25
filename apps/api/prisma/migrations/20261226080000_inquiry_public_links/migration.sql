-- CR-001 (WEB-02): the private link of an inquiry sent from the website. Only a SHA-256 of its code is stored.
CREATE TABLE "inquiry_public_links" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inquiry_public_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "inquiry_public_links_inquiry_id_key" ON "inquiry_public_links"("inquiry_id");
CREATE UNIQUE INDEX "inquiry_public_links_token_hash_key" ON "inquiry_public_links"("token_hash");
ALTER TABLE "inquiry_public_links" ADD CONSTRAINT "inquiry_public_links_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
