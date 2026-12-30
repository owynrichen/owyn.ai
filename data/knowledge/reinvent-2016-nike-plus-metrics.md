---
title: "AWS re:Invent 2016 talk, ARC311: the Nike+ platform and billions of metrics a day"
source: "https://www.youtube.com/watch?v=-LiQCpPj8RM"
fetched: "2026-12-30"
kind: "talk"
---

> Owyn's own talk, given with Thomas Lockney (the video is AWS's). All rights reserved, used with attribution. A summary made from YouTube's captions, not a transcript.

## The talk

Owyn Richen and Thomas Lockney, engineering leaders responsible for Nike's quantified-self platform, spoke at AWS re:Invent in Las Vegas on December 1, 2016, late on the day. Session ARC311, listed as "Evolving a Responsive and Resilient Architecture to Analyze Billions of Metrics". Owyn was a senior director of platform delivery at Nike. The subject: moving Nike+ (behind Nike Run Club and Nike Training Club) from an on-premises monolith to cloud microservices on AWS, using reactive principles.

## Scale and architecture (Nike+, as of 2016)

About ten years of data and more than 1.2 billion activities (runs, training sessions and other workouts, with time series such as GPS, pace and heart rate); billions of metrics a day; millions of runners a week; around a hundred services, deployed about six times a day. The main region was US West 2.

At the re:Invent talk Owyn set out the principles: microservices so teams move independently; reactive systems that are responsive, resilient, elastic and message driven; and DevOps, with operations built in from day one through metrics, logging and tracing. Elasticity mattered because one celebrity post (Kevin Hart was the example) could send thousands of people out running at once.

## The journey of a run

The re:Invent talk followed one runner's run through the system. Thomas Lockney presented most of the run data: every upload is an immutable event, stored in Cassandra and S3; services pass messages through SNS and SQS; because those do not keep order, an ElastiCache Redis lock lets one instance at a time build a user's activity views; a delta service turns changes into commutative deltas so lifetime totals can be applied in any order.

Owyn showed sharing and resilience: during a simulated incident, service discovery (Netflix Eureka) and retries reroute around bad hosts, Cassandra reroutes around a bad node, and trace IDs follow each request. Hashtag leaderboards use Redis sorted sets for fast ranking, with Cassandra as the durable store.

## Personalised training with machine learning

Owyn's part of the re:Invent talk covered the adaptive coaching engine. Nike's master trainers give each workout an effort rating; to make it personal, Apache Airflow ran Spark jobs on Amazon EMR over the data lake in S3, using collaborative filtering to predict how hard each workout would feel to each athlete, falling back to the trainers' rating for people with too little history.

## Lessons

From Owyn: go reactive first, with non-blocking I/O and not just queues, to raise utilisation and so control cost; build tracing in at the core (they were already looking at AWS X-Ray, announced that day); handle out-of-order data. He would tell people starting fresh to look at Kinesis, which was not available in their region early enough; Kafka is a good choice for teams able to run it; conflict-free replicated data types help avoid needing order.

From Thomas Lockney: choose with operational overhead and in-house expertise in mind (SNS and SQS over Kafka, Cassandra over DynamoDB), and design for cost from the start in on-demand infrastructure.

A short line from Owyn's part: "you can't just have resilience at your service level", because the datastore has to be highly available too.

## Open source mentioned

The talk closed by pointing to Nike's open source at engineering.nike.com: Riposte (a non-blocking service framework on Netty), Wingtips (Java tracing), Willow and Elevate (Swift logging and JSON parsing) and Cerberus (secrets management on HashiCorp Vault and AWS KMS, covered in a separate re:Invent talk by colleagues).

## Source notes

Captions are automatic and do not name speakers: who said which part is inferred from the hand-offs. Low-confidence words: "Riposte" and "Netty" are corrected from "repost" and "many"; the count of services is heard as "hundred services".
