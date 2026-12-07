import { Link } from 'react-router-dom'

export default function NotFound() {
  return (
    <section className="container narrow center-block page">
      <h1>Page not found</h1>
      <p className="muted">The page you opened does not exist or has moved. Check the address, or use the buttons below.</p>
      <p>
        <Link className="btn btn-primary" to="/">Homepage</Link>{' '}
        <Link className="btn btn-outline" to="/shop">Shop</Link>
      </p>
    </section>
  )
}
