import Link from "next/link"
import { notFound } from "next/navigation"
import { Appearance } from "../../components/appearance"
import Brand from "../../components/brand"
import { chapters, chapterUrl } from "../chapters"
import styles from "../help.module.css"

type Props = { params: Promise<{ topic?: string[] }> }

function chapterIndex(topic: string[] = []) {
  const index = chapters.findIndex(chapter => chapter.slug === topic.join("/"))
  if (index < 0) notFound()
  return index
}

export async function generateMetadata({ params }: Props) {
  const chapter = chapters[chapterIndex((await params).topic)]
  return { title: chapter.title + " | Merqloom Help", description: chapter.intro }
}

export default async function Help({ params }: Props) {
  const index = chapterIndex((await params).topic)
  const chapter = chapters[index]
  const previous = chapters[index - 1]
  const next = chapters[index + 1]
  return <div className={styles.guide}>
    <a className={styles.skip} href="#article">Skip to article</a>
    <header><Link href="/"><Brand/></Link><span>Help center</span><Appearance/></header>
    <main className={styles.shell}>
      <nav className={styles.contents} aria-label="Guide contents">
        {["Merchants", "Buyers"].map(audience => <div key={audience}><h2>For {audience.toLowerCase()}</h2>
          {chapters.filter(item => item.audience === audience).map(item => <Link key={item.slug} href={chapterUrl(item.slug)} aria-current={item === chapter ? "page" : undefined}>{item.title}</Link>)}
        </div>)}
      </nav>
      <article key={chapter.slug} id="article" tabIndex={-1}>
        <p className={styles.kicker}>{chapter.audience} · Guide {index + 1} of {chapters.length}</p>
        <h1>{chapter.title}</h1><p className={styles.intro}>{chapter.intro}</p>
        {chapter.answers.map(([question, answer], number) => <section key={question} id={'answer-'+(number+1)}>
          <h2>{question}</h2><p>{answer}</p>
        </section>)}
        <a className={styles.action} href={chapter.href}>{chapter.action} ↗</a>
        <nav className={styles.pagination} aria-label="Guide pagination">
          {previous && <Link href={chapterUrl(previous.slug)}><small>← Previous</small>{previous.title}</Link>}
          {next && <Link href={chapterUrl(next.slug)}><small>Next →</small>{next.title}</Link>}
        </nav>
      </article>
      <nav aria-label="On this page" className={styles.outline}><h2>On this page</h2>
        {chapter.answers.map(([question], number) => <a key={question} href={'#answer-'+(number+1)}>{question}</a>)}
      </nav>
    </main>
  </div>
}
