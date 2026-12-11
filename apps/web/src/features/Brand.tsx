/** Display windows into the supplied originals; the logo and IP pixels are not redrawn. */
export function BrandSignature() {
  return (
    <span className="brand-signature" aria-label="观止云创TVC制作中心">
      <svg
        className="brand-wordmark"
        viewBox="520 40 402 118"
        role="img"
        aria-label="观止云创 Logo"
      >
        <image
          href="/brand/guanzhi-cloud-ip-original.png"
          width="1448"
          height="1086"
        />
      </svg>
      <span className="brand-studio-name">TVC 制作中心</span>
    </span>
  );
}

export function CloudMascot({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`cloud-mascot ${className}`}
      viewBox="0 230 510 510"
      role="img"
      aria-label="观止云创云朵 IP"
    >
      <image
        href="/brand/guanzhi-cloud-ip-original.png"
        width="1448"
        height="1086"
      />
    </svg>
  );
}

export function CreativeStage({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`creative-stage ${compact ? "compact" : ""}`}
      aria-hidden="true"
    >
      <div className="stage-topline">
        <span>
          <i /> CREATIVE PARTNER
        </span>
        <span>GZ / TVC</span>
      </div>
      <div className="stage-viewfinder">
        <CloudMascot />
        <span className="stage-note">让好创意，被看见。</span>
      </div>
      <div className="stage-timeline">
        <span>IDEA</span>
        <i />
        <span>STORY</span>
        <i />
        <span>FILM</span>
      </div>
    </div>
  );
}

export function ProductionHero() {
  return (
    <section className="production-hero" aria-label="TVC 广告创作">
      <div className="production-copy">
        <span className="eyebrow">GUANZHI · COMMERCIAL FILM STUDIO</span>
        <h2>让产品，成为主角。</h2>
        <p>从创意、画面到成片，把品牌故事拍进每一帧。</p>
        <div className="production-path">
          <span>01 创意策划</span>
          <i />
          <span>02 画面创作</span>
          <i />
          <span>03 成片交付</span>
        </div>
      </div>
      <CreativeStage compact />
    </section>
  );
}
