import { Link } from 'react-router-dom'

export default function ComingSoon({ feature, stage }) {
  return (
    <section className="container narrow center-block">
      <h1>{feature} is not built yet</h1>
      <p className="muted">
        {stage
          ? `This feature is scheduled for Stage ${stage} of the FrankMarket build. It is not connected to anything yet.`
          : 'This page does not exist yet.'}
      </p>
      <Link className="btn btn-primary" to="/">Back to homepage</Link>
    </section>
  )
}
