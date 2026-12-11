"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Gift, Phone, X } from "lucide-react";
import type { OfferCatalog } from "../../../../packages/contracts/src/offers";
import ServiceBrandLink from "./ServiceBrandLink";
import { SERVICE_COMPANY } from "./service-brand";

export default function OffersDialog({
  autoOpen = false,
  label = "注册福利 · 查看套餐",
}: {
  autoOpen?: boolean;
  label?: string;
}) {
  const [catalog, setCatalog] = useState<OfferCatalog | null>(null);
  const [open, setOpen] = useState(false),
    [loading, setLoading] = useState(false);
  const [error, setError] = useState(""),
    [copied, setCopied] = useState("");
  const [largeQr, setLargeQr] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    contact = useRef<HTMLElement>(null);
  const autoAttempted = useRef(false),
    loadingLock = useRef(false);
  async function load() {
    const response = await fetch("/api/v1/offers", { cache: "no-store" });
    if (!response.ok) throw Error("套餐信息暂时未能加载，请稍后重试。");
    const value = (await response.json()) as OfferCatalog;
    setCatalog(value);
    return value;
  }
  useEffect(() => {
    let cancelled = false;
    load()
      .then((value) => {
        if (
          cancelled ||
          !autoOpen ||
          !value.display.enabled ||
          !value.display.autoOpen ||
          autoAttempted.current
        )
          return;
        autoAttempted.current = true;
        setOpen(true);
      })
      .catch(() => {
        /* The manual entry remains available for retry. */
      });
    return () => {
      cancelled = true;
    };
  }, [autoOpen]);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const el = dialog.current,
      previous = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = previous;
    };
  }, [open]);
  async function show() {
    if (loadingLock.current) return;
    loadingLock.current = true;
    autoAttempted.current = true;
    setOpen(true);
    setLoading(true);
    setError("");
    setCopied("");
    setLargeQr(false);
    try {
      const value = await load();
      if (!value.display.enabled) {
        setOpen(false);
        return;
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
      loadingLock.current = false;
    }
  }
  function close() {
    setOpen(false);
    setLargeQr(false);
  }
  const display = catalog?.display;
  return (
    <>
      {(!catalog || display?.enabled) && (
        <button
          type="button"
          className="offers-trigger"
          onClick={() => void show()}
        >
          <Gift size={17} />
          {label}
          <ArrowUpRight size={16} />
        </button>
      )}
      <dialog
        ref={dialog}
        className="offers-dialog"
        aria-labelledby="offers-title"
        onCancel={close}
        onClose={close}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            const box = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < box.left ||
              event.clientX > box.right ||
              event.clientY < box.top ||
              event.clientY > box.bottom
            )
              close();
          }
        }}
      >
        <header className="offers-header">
          <div>
            <span className="offers-eyebrow">
              GUANZHI · CREATIVE MEMBERSHIP
            </span>
            <h2 id="offers-title">注册福利与套餐服务</h2>
          </div>
          <button
            type="button"
            className="offers-close"
            aria-label="关闭套餐弹窗"
            onClick={close}
            autoFocus
          >
            <X size={22} />
          </button>
        </header>
        <div className="offers-body">
          {loading && <p role="status">正在获取最新套餐…</p>}
          {error && (
            <div className="offers-error" role="alert">
              {error}
              <button type="button" onClick={() => void show()}>
                重新加载
              </button>
            </div>
          )}
          {catalog && !loading && !error && (
            <>
              <section className="offers-gift">
                <div>
                  <span className="offers-eyebrow">
                    新朋友，欢迎来到观止云创
                  </span>
                  <h3>先体验，再选择适合你的创作方案</h3>
                  <p>
                    {catalog.registration.enabled
                      ? "完成邮箱验证注册，即可领取创作体验。"
                      : "当前暂未开放新用户注册，欢迎联系客服了解开通安排。"}
                  </p>
                </div>
                {catalog.registration.enabled && (
                  <>
                    <div className="offers-gift-counts">
                      <span>
                        <strong>{catalog.registration.video}</strong> 次视频
                      </span>
                      <span>
                        <strong>{catalog.registration.image}</strong> 次标准图片
                      </span>
                    </div>
                    <p className="offers-note">
                      注册赠送永久有效，用完为止；开通套餐后优先使用注册赠送。图片赠送仅适用于标准图片制作。
                    </p>
                  </>
                )}
              </section>
              <section aria-labelledby="offers-plans-title">
                <div className="offers-section-title">
                  <h3 id="offers-plans-title">选择适合你的创作节奏</h3>
                  <span>人工开通 · 无在线支付</span>
                </div>
                <div className="offers-plans">
                  {catalog.plans.map((plan) => (
                    <article className="offers-plan" key={plan.id}>
                      <h4>{plan.name}</h4>
                      <div className="offers-price">
                        <span>¥</span>
                        {(plan.priceFen / 100).toLocaleString("zh-CN", {
                          maximumFractionDigits: 2,
                        })}
                        <small> / {plan.days} 天</small>
                      </div>
                      <p className="offers-videos">
                        <strong>{plan.videos}</strong> 次视频生成
                      </p>
                      <p>
                        <Check size={15} />
                        所有视频规格，成功一条扣一次
                      </p>
                      <p>
                        <Check size={15} />
                        {plan.imageUnlimited
                          ? "套餐内全包标准图片制作"
                          : "本套餐不含标准图片制作"}
                      </p>
                      <p className="offers-note">
                        {plan.imageUnlimited
                          ? "套餐有效且视频次数未用完时，图片权益可用。"
                          : "赠送的标准图片次数仍可独立使用。"}
                      </p>
                      <button
                        type="button"
                        className="offers-plan-contact"
                        onClick={() => {
                          contact.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                          contact.current?.focus({ preventScroll: true });
                        }}
                      >
                        联系开通
                        <ArrowUpRight size={16} />
                      </button>
                    </article>
                  ))}
                </div>
                {!catalog.plans.length && (
                  <p className="offers-note">
                    套餐正在调整中，可直接联系我们了解适合你的方案。
                  </p>
                )}
              </section>
              <details className="offers-rules">
                <summary>使用规则与权益说明</summary>
                <ul>
                  <li>
                    套餐自管理员开通时起按天计时，1 天为 24
                    小时。到期后，套餐内未用次数失效，不累计至下期。
                  </li>
                  <li>
                    所有视频规格统一按次计算。提交先占用次数，成功生成后扣除；确认失败退回，结果待核对时暂时保留占用。仅重试保存或下载不重复扣次。
                  </li>
                  <li>
                    先使用首次注册赠送的视频，再使用管理员赠送，最后使用套餐。注册赠送与管理员赠送的视频次数永久有效。
                  </li>
                  <li>
                    套餐标准图片权益仅在套餐有效且视频次数尚未用完时可用；到期或视频次数用完后结束。尚未用完的注册赠送图片次数独立保留。
                  </li>
                </ul>
              </details>
              <section
                ref={contact}
                tabIndex={-1}
                className="offers-contact"
                aria-labelledby="offers-contact-title"
              >
                <div>
                  <span className="offers-eyebrow">LET’S CREATE TOGETHER</span>
                  <h3 id="offers-contact-title">{display!.headline}</h3>
                  <p className="offers-contact-copy">{display!.description}</p>
                  <p>
                    当前平台暂不支持在线充值，套餐由管理员人工开通。请添加微信或电话联系，沟通确认后为你的账号办理。
                  </p>
                  <strong>{display!.contactName}</strong>
                  <a
                    className="offers-phone"
                    href={`tel:${display!.phone.replace(/[^+\d]/g, "")}`}
                  >
                    <Phone size={18} />
                    {display!.phone}
                  </a>
                  <button
                    type="button"
                    className="offers-text-button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(display!.phone);
                        setCopied("电话号码已复制");
                      } catch {
                        setCopied("复制未成功，可直接选择上方号码复制。");
                      }
                    }}
                  >
                    复制联系电话
                  </button>
                  <p role="status" className="offers-note">
                    {copied}
                  </p>
                </div>
                <div className="offers-qr">
                  <button
                    type="button"
                    aria-label={largeQr ? "缩小微信二维码" : "放大微信二维码"}
                    onClick={() => setLargeQr((v) => !v)}
                  >
                    <img
                      src={catalog.qrUrl}
                      className={largeQr ? "is-large" : ""}
                      alt="云创客服与商务合作微信二维码"
                    />
                  </button>
                  <a href={catalog.qrUrl} download="云创客服二维码">
                    保存二维码
                  </a>
                  <p>
                    扫码添加微信，备注“套餐咨询”或“商务合作”。办理套餐时，请提供平台注册用户名。
                  </p>
                </div>
              </section>
              <footer className="offers-footer">
                <p>
                  <ServiceBrandLink /> · 创作技术支持
                </p>
                <p>网站制作与服务提供：{SERVICE_COMPANY}</p>
              </footer>
            </>
          )}
        </div>
        <div className="offers-bottom">
          <span>随时可从“查看套餐”重新打开</span>
          <button type="button" onClick={close}>
            我知道了，继续使用
          </button>
        </div>
      </dialog>
    </>
  );
}
